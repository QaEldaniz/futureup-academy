import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createReadStream, promises as fs } from 'fs';
import path from 'path';
import { anyAuth, adminOrTeacherAuth } from '../middleware/auth.middleware.js';
import { auditLog } from '../utils/audit.js';
import { syncGroupLessons, ensureDefaultGroup, lessonNumbers } from '../utils/lesson-access.js';
import { channelKey, openStream, publish, studentPresence, onPresence, allowUserRequest, closeAll, LiveClient } from '../utils/live-hub.js';
import { lessonViewer, isCourseStaff, resolveCourseGroup, actorName, Viewer } from '../utils/live-access.js';
import { extendSnapshot } from '../utils/live-session.js';
import { markParticipant, touchParticipant, draftAttendance, followStart, followStop, followStopAll } from '../utils/live-attendance.js';
import { getDeck, pickDeck, DeckError } from '../utils/slides-deck.js';
import { notifyLiveStarted } from '../utils/live-notify.js';
import { startLessonAi, sweepInterruptedLessonAi, isLessonAiConfigured, generateCatchUpQuiz } from '../services/lesson-ai.js';
import { isAiOffloadHeavy } from '../services/ai-heavy.js';
import {
  RECORDINGS_DIR, MAX_CHUNK_BYTES, MAX_RECORDING_BYTES, ALLOWED_MIMES, baseMime, absPath, cleanTimeline,
  withLock, finalizeRecording, sweepStaleRecordings, isVideoMime, freeDiskBytes, MIN_FREE_BYTES, sweepRetention,
} from '../utils/live-recordings.js';

/**
 * Live lesson («Вести урок») and lesson recordings. Registered under /api/live.
 *
 * Realtime = one SSE stream per viewer: GET /lessons/:lessonId/stream (students: their group; staff: ?groupId=).
 * The global per-IP rate limit is lifted for /api/live/* (app.ts) — a classroom may share one IP —
 * and replaced by a per-user token bucket here. See docs/live-lesson.md for the nginx location.
 */

type Lesson = {
  id: string; courseId: string; isPublished: boolean; order: number;
  titleAz: string; titleRu: string; titleEn: string;
  materials: Array<{ id: string; url: string; order: number; title: string; type: string }>;
};

const LESSON_SELECT = {
  id: true, courseId: true, isPublished: true, order: true, titleAz: true, titleRu: true, titleEn: true,
  materials: { select: { id: true, url: true, order: true, title: true, type: true }, orderBy: { order: 'asc' as const } },
};

const sessionDto = (s: any) => s && ({
  id: s.id,
  lessonId: s.lessonId,
  groupId: s.groupId,
  materialId: s.materialId,
  deckFileId: s.deckFileId,
  slideCount: s.slideCount,
  currentSlide: s.currentSlide,
  startedAt: s.startedAt,
  endedAt: s.endedAt,
  teacherName: s.teacherName ?? null,
});

const recordingDto = (r: any) => ({
  id: r.id,
  lessonId: r.lessonId,
  courseId: r.courseId,
  groupId: r.groupId,
  liveSessionId: r.liveSessionId,
  title: r.title,
  mime: r.mime,
  kind: isVideoMime(r.mime) ? 'SCREEN' : 'AUDIO',
  sizeBytes: r.sizeBytes,
  durationSec: r.durationSec,
  status: r.status,
  slideTimeline: r.slideTimeline,
  materialId: r.materialId,
  createdAt: r.createdAt,
  finishedAt: r.finishedAt,
  aiStatus: r.aiStatus ?? null,
  aiError: r.aiError ?? null,
  summary: r.summary ?? null,
  hasTranscript: !!(r.transcript && Array.isArray(r.transcript.segments) && r.transcript.segments.length),
  catchUpQuizId: r.catchUpQuizId ?? null,
  catchUpQuizStatus: r.catchUpQuizStatus ?? null,
  catchUpQuizPublished: r.catchUpQuizPublished ?? null,
  group: r.group ? { id: r.group.id, name: r.group.name, isDefault: r.group.isDefault } : undefined,
});

export async function liveRoutes(server: FastifyInstance) {
  // Raw chunk uploads (audio bytes) — at most MAX_CHUNK_BYTES per request
  server.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX_CHUNK_BYTES }, (_req, body, done) => done(null, body));

  // Per-user rate limit (replaces the global per-IP one for /api/live/*)
  async function userLimit(request: FastifyRequest, reply: FastifyReply) {
    const key = `${request.user?.type}:${request.user?.id}`;
    if (!allowUserRequest(key, 20, 80)) {
      return reply.status(429).send({ success: false, message: 'Too many requests' });
    }
  }
  const any = { preHandler: [anyAuth, userLimit] };
  const staff = { preHandler: [adminOrTeacherAuth, userLimit] };

  // ---- helpers ------------------------------------------------------------------------------
  const loadLesson = (id: string) => server.prisma.lesson.findUnique({ where: { id }, select: LESSON_SELECT }) as Promise<Lesson | null>;

  async function lessonAndViewer(request: FastifyRequest, reply: FastifyReply, lessonId: string) {
    const lesson = await loadLesson(lessonId);
    if (!lesson) {
      reply.status(404).send({ success: false, message: 'Lesson not found' });
      return null;
    }
    const viewer = await lessonViewer(server, request.user, lesson);
    if (!viewer) {
      reply.status(403).send({ success: false, message: 'Access denied' });
      return null;
    }
    return { lesson, viewer };
  }

  async function activeSession(lessonId: string, groupId: string) {
    const s = await server.prisma.liveSession.findFirst({ where: { lessonId, groupId, endedAt: null }, orderBy: { startedAt: 'desc' } });
    if (!s) return null;
    const name = await actorName(server, s.actorId, s.actorType);
    return { ...s, teacherName: name };
  }

  /** Session + course-staff check for control endpoints. */
  async function controlledSession(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const s = await server.prisma.liveSession.findUnique({ where: { id } });
    if (!s) {
      reply.status(404).send({ success: false, message: 'Session not found' });
      return null;
    }
    if (!(await isCourseStaff(server, request.user, s.courseId))) {
      reply.status(403).send({ success: false, message: 'Access denied' });
      return null;
    }
    if (s.endedAt) {
      reply.status(409).send({ success: false, code: 'SESSION_ENDED', message: 'The live session has ended' });
      return null;
    }
    return s;
  }

  function presencePayload(channel: string) {
    const st = studentPresence(channel);
    return { count: st.length, students: st.map((c) => ({ id: c.userId, name: c.name || '' })) };
  }

  // Staff in a channel get the list of connected students (throttled per channel)
  const presenceTimers = new Map<string, NodeJS.Timeout>();
  onPresence((channel, client, joined) => {
    if (client.role !== 'student') return;
    if (!joined) {
      // last seen of the participant (attendance / report)
      const [, lessonId, groupId] = channel.split(':');
      server.prisma.liveSession.findFirst({ where: { lessonId, groupId, endedAt: null }, select: { id: true } })
        .then(async (s) => {
          if (!s) return;
          // the same student may still have another tab open
          if (studentPresence(channel).some((c) => c.userId === client.userId)) return touchParticipant(server.prisma, s.id, client.userId);
          return followStop(server.prisma, s.id, client.userId);
        })
        .catch(() => undefined);
    }
    if (presenceTimers.has(channel)) return;
    presenceTimers.set(channel, setTimeout(() => {
      presenceTimers.delete(channel);
      publish(channel, 'presence', presencePayload(channel), (c) => c.role === 'staff');
    }, 500));
  });

  // Recordings left in RECORDING state are finalized after RECORDING_STALE_MIN
  const sweep = setInterval(() => { sweepStaleRecordings(server.prisma, server.log).catch(() => undefined); }, 5 * 60_000);
  // Per-course retention (Course.recordingRetentionDays), hourly
  const retention = setInterval(() => { sweepRetention(server.prisma, server.log).catch(() => undefined); }, 60 * 60_000);
  server.addHook('onReady', async () => {
    sweepStaleRecordings(server.prisma, server.log).catch(() => undefined);
    sweepInterruptedLessonAi(server.prisma).catch(() => undefined);
    sweepRetention(server.prisma, server.log).catch(() => undefined);
  });
  server.addHook('onClose', async () => { clearInterval(sweep); clearInterval(retention); closeAll(); });

  // ---- staff lesson view (any lesson of the course, regardless of lock state) ----------------
  server.get('/lessons/:lessonId/view', staff, async (request, reply) => {
    const { lessonId } = request.params as { lessonId: string };
    const lesson = await server.prisma.lesson.findUnique({
      where: { id: lessonId },
      include: {
        materials: { orderBy: { order: 'asc' } },
        course: { select: { id: true, titleAz: true, titleRu: true, titleEn: true } },
        assignments: { where: { isActive: true }, orderBy: { createdAt: 'asc' }, select: { id: true, title: true, dueDate: true, maxScore: true } },
        quizzes: { orderBy: { createdAt: 'asc' }, select: { id: true, title: true, isPublished: true, timeLimit: true, _count: { select: { questions: true } } } },
      },
    });
    if (!lesson) return reply.status(404).send({ success: false, message: 'Lesson not found' });
    if (!(await isCourseStaff(server, request.user, lesson.courseId))) return reply.status(403).send({ success: false, message: 'Access denied' });

    const def = await ensureDefaultGroup(server.prisma, lesson.courseId);
    const groups = await server.prisma.group.findMany({
      where: { courseId: lesson.courseId },
      orderBy: [{ isDefault: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, name: true, isDefault: true, _count: { select: { enrollments: true } } },
    });
    const groupLessons = await server.prisma.groupLesson.findMany({ where: { lessonId, groupId: { in: groups.map((g) => g.id) } } });
    const openBy = new Map(groupLessons.map((g) => [g.groupId, g.openedAt]));
    const sessions = await server.prisma.liveSession.findMany({ where: { lessonId, endedAt: null } });
    const siblings = await server.prisma.lesson.findMany({
      where: { courseId: lesson.courseId },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, titleAz: true, titleRu: true, titleEn: true },
    });
    const idx = siblings.findIndex((s) => s.id === lessonId);
    const numbers = await lessonNumbers(server.prisma, lesson.courseId);
    const deck = pickDeck(lesson.materials);

    return reply.send({
      success: true,
      data: {
        ...lesson,
        number: numbers.get(lessonId) || String(idx + 1),
        deck,
        groups: groups.map((g) => ({
          id: g.id, name: g.name, isDefault: g.isDefault || g.id === def.id, students: g._count.enrollments,
          lessonOpenedAt: openBy.get(g.id) ?? null,
          liveSessionId: sessions.find((s) => s.groupId === g.id)?.id ?? null,
        })),
        navigation: {
          prev: idx > 0 ? siblings[idx - 1] : null,
          next: idx >= 0 && idx < siblings.length - 1 ? siblings[idx + 1] : null,
          current: idx + 1,
          total: siblings.length,
        },
      },
    });
  });

  // ---- deck PDF --------------------------------------------------------------------------------
  server.get('/lessons/:lessonId/deck', any, async (request, reply) => {
    const { lessonId } = request.params as { lessonId: string };
    const q = request.query as { materialId?: string; refresh?: string };
    const r = await lessonAndViewer(request, reply, lessonId);
    if (!r) return;
    const deck = pickDeck(r.lesson.materials, q.materialId || null);
    if (!deck) return reply.status(404).send({ success: false, code: 'NO_DECK', message: 'The lesson has no Google Slides presentation' });
    try {
      const f = await getDeck(deck.fileId, q.refresh === '1' && r.viewer.kind === 'staff');
      reply.header('Content-Type', 'application/pdf');
      reply.header('Content-Length', String(f.size));
      reply.header('Cache-Control', 'private, max-age=300');
      reply.header('X-Deck-Fetched-At', f.fetchedAt.toISOString());
      return reply.send(createReadStream(f.file));
    } catch (err) {
      if (err instanceof DeckError) {
        return reply.status(err.code === 'DECK_NOT_PUBLIC' ? 422 : 502).send({ success: false, code: err.code, message: err.message });
      }
      throw err;
    }
  });

  // ---- SSE stream --------------------------------------------------------------------------------
  server.get('/lessons/:lessonId/stream', { preHandler: [anyAuth] }, async (request, reply) => {
    const { lessonId } = request.params as { lessonId: string };
    const r = await lessonAndViewer(request, reply, lessonId);
    if (!r) return;
    let groupId: string;
    if (r.viewer.kind === 'student') {
      groupId = r.viewer.groupId;
    } else {
      const g = await resolveCourseGroup(server, r.lesson.courseId, (request.query as any).groupId);
      if (!g) return reply.status(400).send({ success: false, message: 'groupId of this course is required' });
      groupId = g;
    }
    const session = await activeSession(lessonId, groupId);
    const channel = channelKey(lessonId, groupId);
    let name = '';
    if (r.viewer.kind === 'student') {
      const st = await server.prisma.student.findUnique({ where: { id: r.viewer.userId }, select: { name: true } });
      name = st?.name || '';
    }
    const role: LiveClient['role'] = r.viewer.kind === 'staff' ? 'staff' : 'student';
    const extra = session ? await extendSnapshot(server, { session, role, userId: request.user.id }) : {};
    if (session && role === 'student' && !request.user.viewAs) {
      await markParticipant(server.prisma, session.id, request.user.id).catch((err) => request.log.warn({ err }, 'participant'));
      followStart(session.id, request.user.id); // the student panel follows by default
    }
    openStream(request, reply, channel, { userId: request.user.id, userType: request.user.type, role, name }, {
      role,
      groupId,
      session: sessionDto(session),
      ...(role === 'staff' ? { presence: presencePayload(channel) } : {}),
      ...extra,
    });
    return reply;
  });

  // ---- live session control (course staff) ---------------------------------------------------------
  server.post('/lessons/:lessonId/sessions', staff, async (request, reply) => {
    const { lessonId } = request.params as { lessonId: string };
    const body = (request.body || {}) as { groupId?: string; materialId?: string };
    const r = await lessonAndViewer(request, reply, lessonId);
    if (!r) return;
    if (r.viewer.kind !== 'staff') return reply.status(403).send({ success: false, message: 'Access denied' });
    const groupId = await resolveCourseGroup(server, r.lesson.courseId, body.groupId);
    if (!groupId) return reply.status(400).send({ success: false, message: 'groupId of this course is required' });

    // Serialized per lesson + group: double clicks / React strict-mode double effects must not create two sessions
    return withLock(`live:${lessonId}:${groupId}`, async () => {
    const existing = await activeSession(lessonId, groupId);
    if (existing) return reply.send({ success: true, data: { session: sessionDto(existing), resumed: true, warnings: [] } });

    const deck = pickDeck(r.lesson.materials, body.materialId || null);
    const warnings: string[] = [];
    if (!r.lesson.isPublished) warnings.push('LESSON_NOT_PUBLISHED');
    if (!deck) warnings.push('NO_DECK');

    // Teaching the lesson opens it for the group (students must be able to join)
    const rows = await syncGroupLessons(server.prisma, groupId, r.lesson.courseId);
    const row = rows.find((x) => x.lessonId === lessonId);
    if (row && !row.openedAt) {
      await server.prisma.groupLesson.update({
        where: { groupId_lessonId: { groupId, lessonId } },
        data: { openedAt: new Date(), openedById: request.user.id },
      });
      warnings.push('LESSON_OPENED');
    }

    const created = await server.prisma.liveSession.create({
      data: {
        lessonId, groupId, courseId: r.lesson.courseId,
        actorId: request.user.id, actorType: request.user.type,
        materialId: deck?.materialId ?? null, deckFileId: deck?.fileId ?? null,
        slideLog: [{ slide: 1, at: Date.now() }],
      },
    });
    const session = { ...created, teacherName: await actorName(server, created.actorId, created.actorType) };
    publish(channelKey(lessonId, groupId), 'started', { session: sessionDto(session) });
    // students already on the lesson page are participants from the start
    for (const c of studentPresence(channelKey(lessonId, groupId))) {
      if (c.userType === 'student') {
        markParticipant(server.prisma, created.id, c.userId, created.startedAt).catch(() => undefined);
        followStart(created.id, c.userId);
      }
    }
    notifyLiveStarted(server.prisma, {
      courseId: r.lesson.courseId, groupId, lessonId,
      lessonTitle: { az: r.lesson.titleAz, ru: r.lesson.titleRu, en: r.lesson.titleEn },
      teacherName: session.teacherName?.az ?? null,
    }).catch((err) => request.log.warn({ err }, 'live start notification failed'));
    auditLog(server.prisma, request, {
      event: 'LIVE_SESSION_START', userId: request.user.id, userType: request.user.type,
      metadata: { sessionId: created.id, lessonId, groupId, courseId: r.lesson.courseId },
    });
    return reply.status(201).send({ success: true, data: { session: sessionDto(session), resumed: false, warnings } });
    });
  });

  server.get('/sessions/:id', any, async (request, reply) => {
    const { id } = request.params as { id: string };
    const s = await server.prisma.liveSession.findUnique({ where: { id } });
    if (!s) return reply.status(404).send({ success: false, message: 'Session not found' });
    const lesson = await loadLesson(s.lessonId);
    const viewer = lesson && (await lessonViewer(server, request.user, lesson));
    if (!viewer || (viewer.kind === 'student' && viewer.groupId !== s.groupId)) return reply.status(403).send({ success: false, message: 'Access denied' });
    return reply.send({ success: true, data: sessionDto({ ...s, teacherName: await actorName(server, s.actorId, s.actorType) }) });
  });

  server.post('/sessions/:id/slide', staff, async (request, reply) => {
    const s = await controlledSession(request, reply);
    if (!s) return;
    const body = (request.body || {}) as { slide?: number; slideCount?: number };
    const slideCount = Number.isInteger(body.slideCount) && body.slideCount! > 0 && body.slideCount! <= 10_000 ? body.slideCount! : s.slideCount;
    let slide = Number(body.slide);
    if (!Number.isInteger(slide) || slide < 1) return reply.status(400).send({ success: false, message: 'slide must be a positive integer' });
    if (slideCount) slide = Math.min(slide, slideCount);
    const at = Date.now();
    // Broadcast first (latency), persist after
    publish(channelKey(s.lessonId, s.groupId), 'slide', { sessionId: s.id, slide, slideCount, at });
    await server.prisma.liveSession.update({ where: { id: s.id }, data: { currentSlide: slide, slideCount } });
    if (slide !== s.currentSlide) {
      // append to the slide log (time per slide in the report) without rewriting the whole array
      await server.prisma.$executeRaw`UPDATE live_sessions SET "slideLog" = "slideLog" || ${JSON.stringify([{ slide, at }])}::jsonb WHERE id = ${s.id}`;
    }
    return reply.send({ success: true, data: { slide, slideCount } });
  });

  server.post('/sessions/:id/end', staff, async (request, reply) => {
    const s = await controlledSession(request, reply);
    if (!s) return;
    const ended = await server.prisma.liveSession.update({ where: { id: s.id }, data: { endedAt: new Date() } });
    publish(channelKey(s.lessonId, s.groupId), 'ended', { sessionId: s.id });
    await followStopAll(server.prisma, s.id).catch(() => undefined);
    // Attendance draft from the participants (never overwrites rows a teacher already set)
    const attendance = await draftAttendance(server.prisma, s.id).catch((err) => {
      request.log.warn({ err }, 'live attendance draft failed');
      return null;
    });
    auditLog(server.prisma, request, {
      event: 'LIVE_SESSION_END', userId: request.user.id, userType: request.user.type,
      metadata: { sessionId: s.id, lessonId: s.lessonId, groupId: s.groupId },
    });
    return reply.send({ success: true, data: { ...sessionDto(ended), attendance } });
  });

  /** Attendance draft on demand (e.g. before the end). */
  server.post('/sessions/:id/attendance-draft', staff, async (request, reply) => {
    const { id } = request.params as { id: string };
    const s = await server.prisma.liveSession.findUnique({ where: { id } });
    if (!s) return reply.status(404).send({ success: false, message: 'Session not found' });
    if (!(await isCourseStaff(server, request.user, s.courseId))) return reply.status(403).send({ success: false, message: 'Access denied' });
    return reply.send({ success: true, data: await draftAttendance(server.prisma, s.id) });
  });

  // ---- recordings ------------------------------------------------------------------------------------
  async function recordingFor(request: FastifyRequest, reply: FastifyReply, opts: { write?: boolean } = {}) {
    const { id } = request.params as { id: string };
    const rec = await server.prisma.lessonRecording.findUnique({ where: { id } });
    if (!rec) {
      reply.status(404).send({ success: false, message: 'Recording not found' });
      return null;
    }
    const lesson = await loadLesson(rec.lessonId);
    const viewer: Viewer | null = lesson ? await lessonViewer(server, request.user, lesson) : null;
    const ok = viewer && (viewer.kind === 'staff' || (!opts.write && viewer.groupId === rec.groupId && rec.status === 'READY'));
    if (!ok) {
      reply.status(403).send({ success: false, message: 'Access denied' });
      return null;
    }
    return { rec, viewer: viewer!, lesson: lesson! };
  }

  server.post('/recordings', staff, async (request, reply) => {
    const body = (request.body || {}) as { lessonId?: string; groupId?: string; sessionId?: string; mime?: string; title?: string };
    if (typeof body.lessonId !== 'string') return reply.status(400).send({ success: false, message: 'lessonId is required' });
    const r = await lessonAndViewer(request, reply, body.lessonId);
    if (!r) return;
    if (r.viewer.kind !== 'staff') return reply.status(403).send({ success: false, message: 'Access denied' });
    const groupId = await resolveCourseGroup(server, r.lesson.courseId, body.groupId);
    if (!groupId) return reply.status(400).send({ success: false, message: 'groupId of this course is required' });
    const mime = baseMime(body.mime);
    if (!mime) return reply.status(400).send({ success: false, message: `mime must be one of ${Object.keys(ALLOWED_MIMES).join(', ')}` });
    // Disk-space guard: refuse new recordings when the disk is nearly full
    const free = await freeDiskBytes();
    if (free !== null && free < MIN_FREE_BYTES()) {
      return reply.status(507).send({ success: false, code: 'LOW_DISK', message: `Not enough free disk space for recordings (${Math.round(free / 1024 ** 3)} GB left)` });
    }
    let sessionId: string | null = null;
    let deck = pickDeck(r.lesson.materials);
    if (typeof body.sessionId === 'string') {
      const s = await server.prisma.liveSession.findFirst({ where: { id: body.sessionId, lessonId: r.lesson.id, groupId } });
      if (!s) return reply.status(400).send({ success: false, message: 'Unknown live session' });
      sessionId = s.id;
      if (s.materialId && s.deckFileId) deck = { materialId: s.materialId, fileId: s.deckFileId };
    }
    const now = new Date();
    const title = (typeof body.title === 'string' && body.title.trim().slice(0, 200))
      || `${r.lesson.titleRu || r.lesson.titleAz} — ${now.toISOString().slice(0, 16).replace('T', ' ')}`;
    const rec = await server.prisma.lessonRecording.create({
      data: {
        lessonId: r.lesson.id, groupId, courseId: r.lesson.courseId, liveSessionId: sessionId,
        actorId: request.user.id, actorType: request.user.type,
        title, mime, filePath: '', materialId: deck?.materialId ?? null, deckFileId: deck?.fileId ?? null,
      },
    });
    const rel = path.join(r.lesson.courseId, `${rec.id}.${ALLOWED_MIMES[mime]}`);
    await fs.mkdir(path.dirname(absPath(rel)), { recursive: true });
    await fs.writeFile(absPath(rel), Buffer.alloc(0));
    const saved = await server.prisma.lessonRecording.update({ where: { id: rec.id }, data: { filePath: rel } });
    auditLog(server.prisma, request, {
      event: 'LESSON_RECORDING_START', userId: request.user.id, userType: request.user.type,
      metadata: { recordingId: rec.id, lessonId: r.lesson.id, groupId },
    });
    return reply.status(201).send({ success: true, data: recordingDto(saved) });
  });

  /**
   * PUT /recordings/:id/chunks/:seq — raw bytes (application/octet-stream, < 1 MB).
   * seq must be the next expected chunk (nextSeq). A chunk already stored (seq < nextSeq) answers 200
   * { duplicate: true } so retries are idempotent; a gap answers 409 { expected }.
   */
  server.put('/recordings/:id/chunks/:seq', staff, async (request, reply) => {
    const { id, seq: rawSeq } = request.params as { id: string; seq: string };
    const seq = Number(rawSeq);
    if (!Number.isInteger(seq) || seq < 0) return reply.status(400).send({ success: false, message: 'Bad seq' });
    const body = request.body;
    if (!Buffer.isBuffer(body) || body.length === 0) return reply.status(400).send({ success: false, message: 'Send the chunk as application/octet-stream' });
    return withLock(id, async () => {
      const rec = await server.prisma.lessonRecording.findUnique({ where: { id } });
      if (!rec) return reply.status(404).send({ success: false, message: 'Recording not found' });
      if (rec.actorId !== request.user.id) return reply.status(403).send({ success: false, message: 'Only the author uploads chunks' });
      if (seq < rec.nextSeq) return reply.send({ success: true, data: { duplicate: true, nextSeq: rec.nextSeq, sizeBytes: rec.sizeBytes } });
      if (rec.status !== 'RECORDING') return reply.status(409).send({ success: false, code: 'NOT_RECORDING', message: 'Recording is finished' });
      if (seq > rec.nextSeq) return reply.status(409).send({ success: false, code: 'SEQ_GAP', expected: rec.nextSeq, message: `Expected chunk ${rec.nextSeq}` });
      if (rec.sizeBytes + body.length > MAX_RECORDING_BYTES) return reply.status(413).send({ success: false, message: 'Recording is too large' });
      if (seq % 20 === 0) {
        const free = await freeDiskBytes();
        if (free !== null && free < MIN_FREE_BYTES() / 5) return reply.status(507).send({ success: false, code: 'LOW_DISK', message: 'The server disk is full' });
      }
      const file = absPath(rec.filePath);
      // Truncate to the committed size first: a previous append may have died half-way
      const st = await fs.stat(file).catch(() => null);
      if (st && st.size !== rec.sizeBytes) await fs.truncate(file, rec.sizeBytes);
      await fs.appendFile(file, body);
      const updated = await server.prisma.lessonRecording.update({
        where: { id },
        data: { nextSeq: seq + 1, sizeBytes: rec.sizeBytes + body.length, lastChunkAt: new Date() },
      });
      return reply.send({ success: true, data: { duplicate: false, nextSeq: updated.nextSeq, sizeBytes: updated.sizeBytes } });
    });
  });

  /** Progress (duration + slide timeline so far) — sent after every chunk so a closed tab loses nothing. */
  server.post('/recordings/:id/progress', staff, async (request, reply) => {
    const got = await recordingFor(request, reply, { write: true });
    if (!got) return;
    if (got.rec.actorId !== request.user.id) return reply.status(403).send({ success: false, message: 'Only the author' });
    if (got.rec.status !== 'RECORDING') return reply.status(409).send({ success: false, code: 'NOT_RECORDING', message: 'Recording is finished' });
    const body = (request.body || {}) as { durationMs?: number; slideTimeline?: unknown };
    const timeline = body.slideTimeline === undefined ? undefined : cleanTimeline(body.slideTimeline);
    if (timeline === null) return reply.status(400).send({ success: false, message: 'Bad slideTimeline' });
    const durationMs = Number(body.durationMs);
    await server.prisma.lessonRecording.update({
      where: { id: got.rec.id },
      data: {
        ...(Number.isFinite(durationMs) && durationMs >= 0 ? { durationSec: Math.round(durationMs / 1000) } : {}),
        ...(timeline ? { slideTimeline: timeline as any } : {}),
      },
    });
    return reply.send({ success: true });
  });

  server.post('/recordings/:id/finish', staff, async (request, reply) => {
    const got = await recordingFor(request, reply, { write: true });
    if (!got) return;
    if (got.rec.actorId !== request.user.id) return reply.status(403).send({ success: false, message: 'Only the author' });
    const body = (request.body || {}) as { durationMs?: number; slideTimeline?: unknown };
    const timeline = body.slideTimeline === undefined ? null : cleanTimeline(body.slideTimeline);
    if (body.slideTimeline !== undefined && !timeline) return reply.status(400).send({ success: false, message: 'Bad slideTimeline' });
    const done = await withLock(got.rec.id, async () => {
      const fresh = await server.prisma.lessonRecording.findUnique({ where: { id: got.rec.id } });
      if (!fresh || fresh.status !== 'RECORDING') return fresh;
      return finalizeRecording(server.prisma, fresh, { durationMs: Number(body.durationMs), timeline });
    });
    // AI conspect (Groq transcription + Claude) starts automatically unless LESSON_AI_AUTO=false
    if (done?.status === 'READY' && isLessonAiConfigured() && process.env.LESSON_AI_AUTO !== 'false') {
      startLessonAi(server.prisma, done.id, { log: server.log });
    }
    auditLog(server.prisma, request, {
      event: 'LESSON_RECORDING_FINISH', userId: request.user.id, userType: request.user.type,
      metadata: { recordingId: got.rec.id, sizeBytes: done?.sizeBytes, durationSec: done?.durationSec, status: done?.status },
    });
    return reply.send({ success: true, data: done && recordingDto(done) });
  });

  server.get('/lessons/:lessonId/recordings', any, async (request, reply) => {
    const { lessonId } = request.params as { lessonId: string };
    const r = await lessonAndViewer(request, reply, lessonId);
    if (!r) return;
    let where: any = { lessonId };
    if (r.viewer.kind === 'student') {
      where = { lessonId, groupId: r.viewer.groupId, status: 'READY' };
    } else {
      const g = (request.query as any).groupId;
      if (g) {
        const gid = await resolveCourseGroup(server, r.lesson.courseId, g);
        if (!gid) return reply.status(400).send({ success: false, message: 'Unknown group' });
        where.groupId = gid;
      }
    }
    const rows = await server.prisma.lessonRecording.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: { group: { select: { id: true, name: true, isDefault: true } } },
    });
    const quizIds = rows.map((r) => r.catchUpQuizId).filter(Boolean) as string[];
    const published = new Map((quizIds.length ? await server.prisma.quiz.findMany({ where: { id: { in: quizIds } }, select: { id: true, isPublished: true } }) : []).map((q) => [q.id, q.isPublished]));
    return reply.send({ success: true, data: rows.map((r) => recordingDto({ ...r, catchUpQuizPublished: r.catchUpQuizId ? published.get(r.catchUpQuizId) ?? null : null })) });
  });

  server.get('/recordings/:id', any, async (request, reply) => {
    const got = await recordingFor(request, reply);
    if (!got) return;
    return reply.send({ success: true, data: recordingDto(got.rec) });
  });

  /** Recording settings of a course: retention in days (null = forever). */
  server.get('/courses/:courseId/recording-settings', staff, async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    if (!(await isCourseStaff(server, request.user, courseId))) return reply.status(403).send({ success: false, message: 'Access denied' });
    const c = await server.prisma.course.findUnique({ where: { id: courseId }, select: { recordingRetentionDays: true } });
    if (!c) return reply.status(404).send({ success: false, message: 'Course not found' });
    const free = await freeDiskBytes();
    return reply.send({ success: true, data: { retentionDays: c.recordingRetentionDays, freeDiskBytes: free, minFreeBytes: MIN_FREE_BYTES() } });
  });

  server.put('/courses/:courseId/recording-settings', staff, async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    if (!(await isCourseStaff(server, request.user, courseId))) return reply.status(403).send({ success: false, message: 'Access denied' });
    const raw = (request.body as any)?.retentionDays;
    const days = raw === null || raw === '' || raw === undefined ? null : Number(raw);
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > 3650)) return reply.status(400).send({ success: false, message: 'retentionDays: 1..3650 or null' });
    await server.prisma.course.update({ where: { id: courseId }, data: { recordingRetentionDays: days } });
    auditLog(server.prisma, request, { event: 'RECORDING_RETENTION_SET', userId: request.user.id, userType: request.user.type, metadata: { courseId, days } });
    return reply.send({ success: true, data: { retentionDays: days } });
  });

  /** Transcript (searchable on the page). */
  server.get('/recordings/:id/transcript', any, async (request, reply) => {
    const got = await recordingFor(request, reply);
    if (!got) return;
    return reply.send({ success: true, data: got.rec.transcript ?? null });
  });

  /** (Re)generate the «Догнать урок» draft quiz (5 questions) from the AI notes. */
  server.post('/recordings/:id/quiz', staff, async (request, reply) => {
    const got = await recordingFor(request, reply, { write: true });
    if (!got) return;
    if (got.rec.aiStatus !== 'READY') return reply.status(409).send({ success: false, code: 'NOT_READY', message: 'The AI notes are not ready yet' });
    if (isAiOffloadHeavy()) {
      await server.prisma.lessonRecording.update({ where: { id: got.rec.id }, data: { catchUpQuizStatus: 'AWAITING_LOCAL' } });
      return reply.status(202).send({ success: true, data: { status: 'AWAITING_LOCAL' } });
    }
    await server.prisma.lessonRecording.update({ where: { id: got.rec.id }, data: { catchUpQuizStatus: 'GENERATING' } });
    generateCatchUpQuiz(server.prisma, got.rec.id).catch(async (err) => {
      server.log.warn({ err }, 'catch-up quiz failed');
      await server.prisma.lessonRecording.update({ where: { id: got.rec.id }, data: { catchUpQuizStatus: 'FAILED' } }).catch(() => undefined);
    });
    return reply.status(202).send({ success: true, data: { status: 'GENERATING' } });
  });

  /**
   * «Догнать урок» for a student: the newest READY recording of the student's group made in a live session the
   * student did not join → recording + its notes + the catch-up quiz (only once the teacher published it).
   */
  server.get('/lessons/:lessonId/catch-up', any, async (request, reply) => {
    const { lessonId } = request.params as { lessonId: string };
    const r = await lessonAndViewer(request, reply, lessonId);
    if (!r) return;
    if (r.viewer.kind !== 'student') return reply.send({ success: true, data: null });
    const rec = await server.prisma.lessonRecording.findFirst({
      where: { lessonId, groupId: r.viewer.groupId, status: 'READY', liveSessionId: { not: null } },
      orderBy: { createdAt: 'desc' },
    });
    if (!rec) return reply.send({ success: true, data: null });
    const joined = await server.prisma.liveParticipant.findUnique({ where: { sessionId_studentId: { sessionId: rec.liveSessionId!, studentId: request.user.id } } });
    if (joined) return reply.send({ success: true, data: null });
    const quiz = rec.catchUpQuizId
      ? await server.prisma.quiz.findFirst({ where: { id: rec.catchUpQuizId, isPublished: true, isActive: true }, select: { id: true, title: true } })
      : null;
    return reply.send({ success: true, data: { recordingId: rec.id, title: rec.title, hasNotes: rec.aiStatus === 'READY', quiz } });
  });

  /** (Re)generate the AI conspect. Body { force?: boolean } — force re-transcribes too. */
  server.post('/recordings/:id/ai', staff, async (request, reply) => {
    const got = await recordingFor(request, reply, { write: true });
    if (!got) return;
    if (got.rec.status !== 'READY') return reply.status(409).send({ success: false, code: 'NOT_READY', message: 'Recording is not finished' });
    if (!isLessonAiConfigured()) return reply.status(503).send({ success: false, code: 'NO_GROQ_KEY', message: 'Transcription is not configured (GROQ_API_KEY)' });
    const { force } = (request.body || {}) as { force?: boolean };
    const started = startLessonAi(server.prisma, got.rec.id, { force: !!force, log: server.log });
    if (started) {
      await server.prisma.lessonRecording.update({ where: { id: got.rec.id }, data: { aiStatus: 'TRANSCRIBING', aiError: null, aiUpdatedAt: new Date() } }).catch(() => undefined);
    }
    return reply.status(202).send({ success: true, data: { started, offloadHeavy: isAiOffloadHeavy() } });
  });

  server.patch('/recordings/:id', staff, async (request, reply) => {
    const got = await recordingFor(request, reply, { write: true });
    if (!got) return;
    const { title } = (request.body || {}) as { title?: string };
    if (typeof title !== 'string' || !title.trim()) return reply.status(400).send({ success: false, message: 'title is required' });
    const updated = await server.prisma.lessonRecording.update({ where: { id: got.rec.id }, data: { title: title.trim().slice(0, 200) } });
    return reply.send({ success: true, data: recordingDto(updated) });
  });

  server.delete('/recordings/:id', staff, async (request, reply) => {
    const got = await recordingFor(request, reply, { write: true });
    if (!got) return;
    await withLock(got.rec.id, async () => {
      await server.prisma.lessonRecording.delete({ where: { id: got.rec.id } });
      if (got.rec.aiMaterialId) await server.prisma.aiTutorMaterial.deleteMany({ where: { id: got.rec.aiMaterialId } });
      if (got.rec.filePath) await fs.rm(absPath(got.rec.filePath), { force: true });
    });
    auditLog(server.prisma, request, {
      event: 'LESSON_RECORDING_DELETE', userId: request.user.id, userType: request.user.type,
      metadata: { recordingId: got.rec.id, lessonId: got.rec.lessonId, title: got.rec.title },
    });
    return reply.send({ success: true });
  });

  /** Audio with HTTP Range support (seeking). Auth = session cookie; no public URLs. */
  server.get('/recordings/:id/audio', { preHandler: [anyAuth] }, async (request, reply) => {
    const got = await recordingFor(request, reply);
    if (!got) return;
    const file = absPath(got.rec.filePath);
    const st = await fs.stat(file).catch(() => null);
    if (!st || !st.size) return reply.status(404).send({ success: false, message: 'Audio file not found' });
    const size = st.size;
    reply.header('Accept-Ranges', 'bytes');
    reply.header('Content-Type', got.rec.mime);
    reply.header('Cache-Control', 'private, no-store');
    const range = request.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      let start = m && m[1] ? Number(m[1]) : NaN;
      let end = m && m[2] ? Number(m[2]) : size - 1;
      if (m && !m[1] && m[2]) { start = Math.max(0, size - Number(m[2])); end = size - 1; }
      if (!m || !Number.isFinite(start) || start >= size || end < start) {
        reply.header('Content-Range', `bytes */${size}`);
        return reply.status(416).send();
      }
      end = Math.min(end, size - 1);
      reply.status(206);
      reply.header('Content-Range', `bytes ${start}-${end}/${size}`);
      reply.header('Content-Length', String(end - start + 1));
      return reply.send(createReadStream(file, { start, end }));
    }
    reply.header('Content-Length', String(size));
    return reply.send(createReadStream(file));
  });

  server.log.info({ dir: RECORDINGS_DIR }, 'live lesson recordings dir');
}
