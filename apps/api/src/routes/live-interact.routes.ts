import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { Prisma } from '@prisma/client';
import { anyAuth, adminOrTeacherAuth } from '../middleware/auth.middleware.js';
import { channelKey, publish, allowUserRequest } from '../utils/live-hub.js';
import { staffSession, studentSession, addSnapshotExtender } from '../utils/live-session.js';
import { awardXP } from '../utils/gamification.js';
import { lessonViewer, isCourseStaff, actorName } from '../utils/live-access.js';
import { followStart, followStop } from '../utils/live-attendance.js';
import { effectiveGroupId } from '../utils/lesson-access.js';

/**
 * Interactive parts of a live lesson, on the same SSE channel as the slide sync (docs/live-lesson.md → Extras).
 * Registered under /api/live next to live.routes.ts (same per-user rate limit, no per-IP limit).
 */
export async function liveInteractRoutes(server: FastifyInstance) {
  async function userLimit(request: FastifyRequest, reply: FastifyReply) {
    if (!allowUserRequest(`${request.user?.type}:${request.user?.id}`, 20, 80)) {
      return reply.status(429).send({ success: false, message: 'Too many requests' });
    }
  }
  const any = { preHandler: [anyAuth, userLimit] };
  const staff = { preHandler: [adminOrTeacherAuth, userLimit] };
  const toStaff = (s: { lessonId: string; groupId: string }, event: string, data: unknown) =>
    publish(channelKey(s.lessonId, s.groupId), event, data, (c) => c.role === 'staff');
  const toAll = (s: { lessonId: string; groupId: string }, event: string, data: unknown) =>
    publish(channelKey(s.lessonId, s.groupId), event, data);

  // ------------------------------------------------------------------------------------------
  // B. «Не понял» — per-slide counter for the teacher, heatmap after the lesson
  // ------------------------------------------------------------------------------------------
  async function confusionCounts(sessionId: string) {
    const rows = await server.prisma.liveConfusion.groupBy({ by: ['slide'], where: { sessionId }, _count: { _all: true } });
    return Object.fromEntries(rows.map((r) => [r.slide, r._count._all])) as Record<number, number>;
  }

  addSnapshotExtender(async (_srv, { session, role, userId }) => {
    if (role === 'staff') return { confused: await confusionCounts(session.id) };
    const mine = await server.prisma.liveConfusion.findMany({ where: { sessionId: session.id, studentId: userId }, select: { slide: true } });
    return { myConfused: mine.map((m) => m.slide) };
  });

  server.post('/sessions/:id/confused', any, async (request, reply) => {
    const s = await studentSession(server, request, reply);
    if (!s) return;
    const body = (request.body || {}) as { slide?: number; on?: boolean };
    const slide = Number(body.slide);
    if (!Number.isInteger(slide) || slide < 1 || slide > 10_000) return reply.status(400).send({ success: false, message: 'slide is required' });
    const key = { sessionId_studentId_slide: { sessionId: s.id, studentId: request.user.id, slide } };
    if (body.on === false) await server.prisma.liveConfusion.deleteMany({ where: { sessionId: s.id, studentId: request.user.id, slide } });
    else await server.prisma.liveConfusion.upsert({ where: key, create: { sessionId: s.id, studentId: request.user.id, slide }, update: {} });
    const count = await server.prisma.liveConfusion.count({ where: { sessionId: s.id, slide } });
    toStaff(s, 'confused', { slide, count });
    return reply.send({ success: true, data: { slide, on: body.on !== false, count } });
  });

  /** Heatmap: [{ slide, count }] for the teacher / admins (also after the session ended). */
  server.get('/sessions/:id/confusion', staff, async (request, reply) => {
    const s = await staffSession(server, request, reply);
    if (!s) return;
    const counts = await confusionCounts(s.id);
    return reply.send({ success: true, data: Object.entries(counts).map(([slide, count]) => ({ slide: Number(slide), count })).sort((a, b) => a.slide - b.slide) });
  });

  // ------------------------------------------------------------------------------------------
  // C. Live mini-poll
  // ------------------------------------------------------------------------------------------
  type PollOption = { id: string; text: string };
  const pollPublic = (p: any) => ({
    id: p.id, sessionId: p.sessionId, question: p.question, options: p.options as PollOption[], multiple: p.multiple,
    slide: p.slide, status: p.status, createdAt: p.createdAt, hasCorrect: Array.isArray(p.correct) && p.correct.length > 0,
  });
  async function pollResults(pollId: string) {
    const answers = await server.prisma.livePollAnswer.findMany({ where: { pollId }, select: { optionIds: true, correct: true } });
    const counts: Record<string, number> = {};
    for (const a of answers) for (const o of (a.optionIds as string[]) || []) counts[o] = (counts[o] || 0) + 1;
    return { pollId, counts, total: answers.length, correctCount: answers.filter((a) => a.correct).length };
  }
  const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

  addSnapshotExtender(async (_srv, { session, role, userId }) => {
    const poll = await server.prisma.livePoll.findFirst({ where: { sessionId: session.id, status: 'OPEN' }, orderBy: { createdAt: 'desc' } });
    if (!poll) return {};
    if (role === 'staff') return { poll: { ...pollPublic(poll), correct: poll.correct }, pollResults: await pollResults(poll.id) };
    const mine = await server.prisma.livePollAnswer.findUnique({ where: { pollId_studentId: { pollId: poll.id, studentId: userId } } });
    return { poll: pollPublic(poll), myPollAnswer: mine ? { optionIds: mine.optionIds } : null };
  });

  server.post('/sessions/:id/polls', staff, async (request, reply) => {
    const s = await staffSession(server, request, reply, { active: true });
    if (!s) return;
    const b = (request.body || {}) as { question?: string; options?: unknown; multiple?: boolean; correct?: unknown; slide?: number; xp?: number };
    const question = typeof b.question === 'string' ? b.question.trim().slice(0, 500) : '';
    const texts = Array.isArray(b.options) ? b.options.map((o) => (typeof o === 'string' ? o.trim().slice(0, 200) : '')).filter(Boolean) : [];
    if (!question || texts.length < 2 || texts.length > 10) return reply.status(400).send({ success: false, message: 'question and 2–10 options are required' });
    const options: PollOption[] = texts.map((text, i) => ({ id: String.fromCharCode(97 + i), text }));
    const correctIdx = Array.isArray(b.correct) ? [...new Set(b.correct.map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < options.length))] : [];
    const multiple = !!b.multiple;
    if (!multiple && correctIdx.length > 1) return reply.status(400).send({ success: false, message: 'Single choice poll has one correct option' });
    const xp = Number.isInteger(b.xp) && b.xp! >= 0 && b.xp! <= 100 ? b.xp! : 10;
    await server.prisma.livePoll.updateMany({ where: { sessionId: s.id, status: 'OPEN' }, data: { status: 'CLOSED', closedAt: new Date() } });
    const poll = await server.prisma.livePoll.create({
      data: {
        sessionId: s.id, question, options: options as any, multiple, xp,
        correct: correctIdx.length ? (correctIdx.map((i) => options[i].id) as any) : undefined,
        slide: Number.isInteger(b.slide) ? b.slide : s.currentSlide,
      },
    });
    toAll(s, 'poll', pollPublic(poll));
    return reply.status(201).send({ success: true, data: { ...pollPublic(poll), correct: poll.correct } });
  });

  async function pollWithSession(request: FastifyRequest, reply: FastifyReply) {
    const { pollId } = request.params as { pollId: string };
    const poll = await server.prisma.livePoll.findUnique({ where: { id: pollId } });
    if (!poll) {
      reply.status(404).send({ success: false, message: 'Poll not found' });
      return null;
    }
    (request.params as any).id = poll.sessionId;
    return poll;
  }

  server.post('/polls/:pollId/answer', any, async (request, reply) => {
    const poll = await pollWithSession(request, reply);
    if (!poll) return;
    const s = await studentSession(server, request, reply);
    if (!s) return;
    if (poll.status !== 'OPEN') return reply.status(409).send({ success: false, code: 'POLL_CLOSED', message: 'The poll is closed' });
    const ids = Array.isArray((request.body as any)?.optionIds) ? [...new Set(((request.body as any).optionIds as unknown[]).map(String))] : [];
    const valid = new Set((poll.options as PollOption[]).map((o) => o.id));
    if (!ids.length || ids.some((i) => !valid.has(i)) || (!poll.multiple && ids.length > 1)) {
      return reply.status(400).send({ success: false, message: 'Bad optionIds' });
    }
    const correctIds = Array.isArray(poll.correct) ? (poll.correct as string[]) : null;
    const correct = correctIds && correctIds.length ? sameSet(ids, correctIds) : null;
    try {
      await server.prisma.livePollAnswer.create({
        data: { pollId: poll.id, studentId: request.user.id, optionIds: ids as any, correct, xpAwarded: correct ? poll.xp : 0 },
      });
    } catch {
      return reply.status(409).send({ success: false, code: 'ALREADY_ANSWERED', message: 'Already answered' });
    }
    // The answer row is created once per student → the XP is awarded once (idempotent)
    if (correct && poll.xp > 0) await awardXP(request.user.id, poll.xp, 'live_poll', poll.id);
    toStaff(s, 'poll_results', await pollResults(poll.id));
    return reply.send({ success: true, data: { optionIds: ids } });
  });

  server.post('/polls/:pollId/close', staff, async (request, reply) => {
    const poll = await pollWithSession(request, reply);
    if (!poll) return;
    const s = await staffSession(server, request, reply);
    if (!s) return;
    const closed = poll.status === 'OPEN'
      ? await server.prisma.livePoll.update({ where: { id: poll.id }, data: { status: 'CLOSED', closedAt: new Date() } })
      : poll;
    const results = await pollResults(poll.id);
    toAll(s, 'poll_closed', { ...pollPublic(closed), correct: closed.correct, results });
    return reply.send({ success: true, data: { ...pollPublic(closed), correct: closed.correct, results } });
  });

  /** All polls of the session with results (teacher, report). */
  server.get('/sessions/:id/polls', staff, async (request, reply) => {
    const s = await staffSession(server, request, reply);
    if (!s) return;
    const polls = await server.prisma.livePoll.findMany({ where: { sessionId: s.id }, orderBy: { createdAt: 'asc' } });
    const data = [];
    for (const p of polls) data.push({ ...pollPublic(p), correct: p.correct, results: await pollResults(p.id) });
    return reply.send({ success: true, data });
  });

  // ------------------------------------------------------------------------------------------
  // E. Student questions tied to a slide + personal bookmarks on recordings
  // ------------------------------------------------------------------------------------------
  async function names(ids: string[]) {
    const rows = ids.length ? await server.prisma.student.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } }) : [];
    return new Map(rows.map((r) => [r.id, r.name]));
  }
  /** Staff see who asked; students see the questions anonymously (+ `mine`). */
  async function questionsDto(rows: any[], viewer: { staff: boolean; userId: string }) {
    const n = viewer.staff ? await names(rows.map((r) => r.studentId)) : new Map();
    return rows.map((q) => ({
      id: q.id, sessionId: q.sessionId, slide: q.slide, text: q.text, answer: q.answer, answeredAt: q.answeredAt, createdAt: q.createdAt,
      mine: q.studentId === viewer.userId,
      ...(viewer.staff ? { studentId: q.studentId, studentName: n.get(q.studentId) || '' } : {}),
    }));
  }

  addSnapshotExtender(async (_srv, { session, role, userId }) => {
    const rows = await server.prisma.liveQuestion.findMany({
      where: { sessionId: session.id, ...(role === 'student' ? { studentId: userId } : {}) },
      orderBy: { createdAt: 'asc' },
    });
    return { questions: await questionsDto(rows, { staff: role === 'staff', userId }) };
  });

  server.post('/sessions/:id/questions', any, async (request, reply) => {
    const s = await studentSession(server, request, reply);
    if (!s) return;
    const b = (request.body || {}) as { text?: string; slide?: number };
    const text = typeof b.text === 'string' ? b.text.trim().slice(0, 1000) : '';
    const slide = Number.isInteger(b.slide) && b.slide! > 0 ? b.slide! : s.currentSlide;
    if (!text) return reply.status(400).send({ success: false, message: 'text is required' });
    const q = await server.prisma.liveQuestion.create({ data: { sessionId: s.id, studentId: request.user.id, slide, text } });
    const [forStaff] = await questionsDto([q], { staff: true, userId: '' });
    toStaff(s, 'question', forStaff);
    const [mine] = await questionsDto([q], { staff: false, userId: request.user.id });
    return reply.status(201).send({ success: true, data: mine });
  });

  server.post('/questions/:qid/answer', staff, async (request, reply) => {
    const { qid } = request.params as { qid: string };
    const q = await server.prisma.liveQuestion.findUnique({ where: { id: qid } });
    if (!q) return reply.status(404).send({ success: false, message: 'Question not found' });
    (request.params as any).id = q.sessionId;
    const s = await staffSession(server, request, reply);
    if (!s) return;
    const b = (request.body || {}) as { answer?: string; answered?: boolean };
    const answered = b.answered !== false;
    const updated = await server.prisma.liveQuestion.update({
      where: { id: q.id },
      data: {
        answeredAt: answered ? q.answeredAt || new Date() : null,
        ...(typeof b.answer === 'string' ? { answer: b.answer.trim().slice(0, 2000) || null } : {}),
      },
    });
    const [forStaff] = await questionsDto([updated], { staff: true, userId: '' });
    toStaff(s, 'question_answered', forStaff);
    publish(channelKey(s.lessonId, s.groupId), 'question_answered', { id: updated.id, answer: updated.answer, answeredAt: updated.answeredAt },
      (c) => c.role === 'student' && c.userId === q.studentId);
    return reply.send({ success: true, data: forStaff });
  });

  /** Questions of a session: staff all (with names); students of the group anonymized. */
  async function sessionQuestionsFor(request: FastifyRequest, reply: FastifyReply, sessionId: string) {
    const s = await server.prisma.liveSession.findUnique({ where: { id: sessionId } });
    if (!s) { reply.status(404).send({ success: false, message: 'Session not found' }); return null; }
    const lesson = await server.prisma.lesson.findUnique({ where: { id: s.lessonId }, select: { id: true, courseId: true, isPublished: true } });
    const viewer = lesson ? await lessonViewer(server, request.user, lesson) : null;
    if (!viewer || (viewer.kind === 'student' && viewer.groupId !== s.groupId)) { reply.status(403).send({ success: false, message: 'Access denied' }); return null; }
    const rows = await server.prisma.liveQuestion.findMany({ where: { sessionId }, orderBy: { createdAt: 'asc' } });
    return questionsDto(rows, { staff: viewer.kind === 'staff', userId: request.user.id });
  }

  server.get('/sessions/:id/questions', any, async (request, reply) => {
    const data = await sessionQuestionsFor(request, reply, (request.params as any).id);
    if (data) return reply.send({ success: true, data });
  });

  /** Recording access: staff of the course, or a student of the recording's group (lesson open, READY). */
  async function recordingAccess(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const rec = await server.prisma.lessonRecording.findUnique({ where: { id } });
    if (!rec) { reply.status(404).send({ success: false, message: 'Recording not found' }); return null; }
    const lesson = await server.prisma.lesson.findUnique({ where: { id: rec.lessonId }, select: { id: true, courseId: true, isPublished: true } });
    const viewer = lesson ? await lessonViewer(server, request.user, lesson) : null;
    if (!viewer || (viewer.kind === 'student' && (viewer.groupId !== rec.groupId || rec.status !== 'READY'))) {
      reply.status(403).send({ success: false, message: 'Access denied' });
      return null;
    }
    return rec;
  }

  server.get('/recordings/:id/questions', any, async (request, reply) => {
    const rec = await recordingAccess(request, reply);
    if (!rec) return;
    if (!rec.liveSessionId) return reply.send({ success: true, data: [] });
    const data = await sessionQuestionsFor(request, reply, rec.liveSessionId);
    if (data) return reply.send({ success: true, data });
  });

  server.get('/recordings/:id/bookmarks', any, async (request, reply) => {
    const rec = await recordingAccess(request, reply);
    if (!rec) return;
    const rows = await server.prisma.recordingBookmark.findMany({
      where: { recordingId: rec.id, userId: request.user.id, userType: request.user.type },
      orderBy: { t: 'asc' },
    });
    return reply.send({ success: true, data: rows.map((b) => ({ id: b.id, t: b.t, note: b.note, createdAt: b.createdAt })) });
  });

  server.post('/recordings/:id/bookmarks', any, async (request, reply) => {
    const rec = await recordingAccess(request, reply);
    if (!rec) return;
    const b = (request.body || {}) as { t?: number; note?: string };
    const t = Math.round(Number(b.t));
    if (!Number.isFinite(t) || t < 0 || t > 48 * 3600_000) return reply.status(400).send({ success: false, message: 't (ms) is required' });
    const count = await server.prisma.recordingBookmark.count({ where: { recordingId: rec.id, userId: request.user.id } });
    if (count >= 200) return reply.status(400).send({ success: false, message: 'Too many bookmarks' });
    const row = await server.prisma.recordingBookmark.create({
      data: { recordingId: rec.id, userId: request.user.id, userType: request.user.type, t, note: typeof b.note === 'string' ? b.note.trim().slice(0, 300) || null : null },
    });
    return reply.status(201).send({ success: true, data: { id: row.id, t: row.t, note: row.note, createdAt: row.createdAt } });
  });

  server.delete('/bookmarks/:bid', any, async (request, reply) => {
    const { bid } = request.params as { bid: string };
    const res = await server.prisma.recordingBookmark.deleteMany({ where: { id: bid, userId: request.user.id, userType: request.user.type } });
    if (!res.count) return reply.status(404).send({ success: false, message: 'Bookmark not found' });
    return reply.send({ success: true });
  });

  // ------------------------------------------------------------------------------------------
  // G. Laser pointer: relative coordinates on the current slide, throttled by the client (~10/s), not stored
  // ------------------------------------------------------------------------------------------
  const pointerAuth = new Map<string, { s: { id: string; lessonId: string; groupId: string; currentSlide: number }; until: number }>();
  server.post('/sessions/:id/pointer', staff, async (request, reply) => {
    const { id } = request.params as { id: string };
    const key = `${id}:${request.user.id}`;
    let cached = pointerAuth.get(key);
    if (!cached || cached.until < Date.now()) {
      const s = await staffSession(server, request, reply, { active: true });
      if (!s) return;
      cached = { s, until: Date.now() + 30_000 }; // authorization cached briefly: up to 10 requests/s
      pointerAuth.set(key, cached);
      if (pointerAuth.size > 1000) for (const [k, v] of pointerAuth) if (v.until < Date.now()) pointerAuth.delete(k);
    }
    const b = (request.body || {}) as { x?: number; y?: number; slide?: number; off?: boolean };
    if (b.off) {
      publish(channelKey(cached.s.lessonId, cached.s.groupId), 'pointer', { off: true }, (c) => c.role === 'student');
      return reply.send({ success: true });
    }
    const x = Number(b.x), y = Number(b.y);
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return reply.status(400).send({ success: false, message: 'x, y in 0..1' });
    const slide = Number.isInteger(b.slide) ? b.slide : cached.s.currentSlide;
    publish(channelKey(cached.s.lessonId, cached.s.groupId), 'pointer', { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000, slide }, (c) => c.role === 'student');
    return reply.send({ success: true });
  });

  // ------------------------------------------------------------------------------------------
  // H. Shared timer («перерыв N мин» / exercise countdown) — stored on the session, everyone sees it
  // ------------------------------------------------------------------------------------------
  const timerOut = (t: any) => (t && new Date(t.endsAt).getTime() > Date.now() ? { ...t, serverNow: new Date().toISOString() } : null);
  addSnapshotExtender(async (_srv, { session }) => ({ timer: timerOut(session.timer) }));

  server.post('/sessions/:id/timer', staff, async (request, reply) => {
    const s = await staffSession(server, request, reply, { active: true });
    if (!s) return;
    const b = (request.body || {}) as { minutes?: number; kind?: string; cancel?: boolean };
    let timer: any = null;
    if (!b.cancel) {
      const minutes = Number(b.minutes);
      if (!(minutes > 0 && minutes <= 180)) return reply.status(400).send({ success: false, message: 'minutes: 0..180' });
      const kind = b.kind === 'exercise' ? 'exercise' : 'break';
      const now = new Date();
      timer = { kind, minutes, startedAt: now.toISOString(), endsAt: new Date(now.getTime() + minutes * 60_000).toISOString() };
    }
    await server.prisma.liveSession.update({ where: { id: s.id }, data: { timer: timer ?? Prisma.DbNull } });
    toAll(s, 'timer', { timer: timerOut(timer) });
    return reply.send({ success: true, data: timerOut(timer) });
  });

  // ------------------------------------------------------------------------------------------
  // I. Post-lesson report (teacher; read-only for admins incl. EDITOR / CEO)
  // ------------------------------------------------------------------------------------------
  server.post('/sessions/:id/follow', any, async (request, reply) => {
    const s = await studentSession(server, request, reply);
    if (!s) return;
    const following = !!(request.body as any)?.following;
    if (following) followStart(s.id, request.user.id);
    else await followStop(server.prisma, s.id, request.user.id);
    return reply.send({ success: true });
  });

  /** Sessions of a lesson (newest first) for the report links. */
  server.get('/lessons/:lessonId/sessions', staff, async (request, reply) => {
    const { lessonId } = request.params as { lessonId: string };
    const lesson = await server.prisma.lesson.findUnique({ where: { id: lessonId }, select: { courseId: true } });
    if (!lesson) return reply.status(404).send({ success: false, message: 'Lesson not found' });
    if (!(await isCourseStaff(server, request.user, lesson.courseId))) return reply.status(403).send({ success: false, message: 'Access denied' });
    const rows = await server.prisma.liveSession.findMany({
      where: { lessonId }, orderBy: { startedAt: 'desc' }, take: 50,
      select: { id: true, groupId: true, startedAt: true, endedAt: true, group: { select: { name: true } }, _count: { select: { participants: true } } },
    });
    return reply.send({ success: true, data: rows.map((r) => ({ id: r.id, groupId: r.groupId, groupName: r.group.name, startedAt: r.startedAt, endedAt: r.endedAt, participants: r._count.participants })) });
  });

  server.get('/sessions/:id/report', staff, async (request, reply) => {
    const s = await staffSession(server, request, reply);
    if (!s) return;
    const end = s.endedAt ? s.endedAt.getTime() : Date.now();
    const [lesson, group, participants, enrollments, confusions, polls, questions, recordings, attendance] = await Promise.all([
      server.prisma.lesson.findUnique({ where: { id: s.lessonId }, select: { titleAz: true, titleRu: true, titleEn: true, courseId: true } }),
      server.prisma.group.findUnique({ where: { id: s.groupId }, select: { name: true } }),
      server.prisma.liveParticipant.findMany({ where: { sessionId: s.id }, orderBy: { firstJoinedAt: 'asc' } }),
      server.prisma.studentCourse.findMany({
        where: { courseId: s.courseId, status: { not: 'DROPPED' }, student: { isTest: false } },
        select: { studentId: true, groupId: true, group: { select: { courseId: true } } },
      }),
      server.prisma.liveConfusion.groupBy({ by: ['slide'], where: { sessionId: s.id }, _count: { _all: true } }),
      server.prisma.livePoll.findMany({ where: { sessionId: s.id }, orderBy: { createdAt: 'asc' } }),
      server.prisma.liveQuestion.findMany({ where: { sessionId: s.id }, orderBy: { createdAt: 'asc' } }),
      server.prisma.lessonRecording.findMany({ where: { liveSessionId: s.id }, select: { id: true, title: true, mime: true, durationSec: true, status: true, sizeBytes: true } }),
      server.prisma.attendance.findMany({
        where: { courseId: s.courseId, date: (() => { const d = new Date(s.startedAt); d.setHours(0, 0, 0, 0); return d; })() },
        select: { studentId: true, status: true, note: true },
      }),
    ]);
    const groupSize = enrollments.filter((e) => effectiveGroupId(s.courseId, e.groupId, e.group?.courseId ?? null) === s.groupId).length;
    const nameMap = await names([...participants.map((p) => p.studentId), ...questions.map((q) => q.studentId)]);
    const att = new Map(attendance.map((a) => [a.studentId, a]));
    const durationMs = end - s.startedAt.getTime();
    const lateMs = Number(process.env.LIVE_LATE_AFTER_MIN || 10) * 60_000;

    // time per slide from the slide log
    const log = (Array.isArray(s.slideLog) ? (s.slideLog as Array<{ slide: number; at: number }>) : []).slice().sort((a, b) => a.at - b.at);
    const perSlide = new Map<number, number>();
    log.forEach((e, i) => perSlide.set(e.slide, (perSlide.get(e.slide) || 0) + Math.max(0, (log[i + 1]?.at ?? end) - e.at)));

    const pollData = [];
    for (const p of polls) {
      const answers = await server.prisma.livePollAnswer.findMany({ where: { pollId: p.id }, select: { optionIds: true, correct: true } });
      const counts: Record<string, number> = {};
      for (const a of answers) for (const o of (a.optionIds as string[]) || []) counts[o] = (counts[o] || 0) + 1;
      pollData.push({ id: p.id, question: p.question, options: p.options, correct: p.correct, slide: p.slide, total: answers.length, correctCount: answers.filter((a) => a.correct).length, counts });
    }

    return reply.send({
      success: true,
      data: {
        session: { id: s.id, lessonId: s.lessonId, groupId: s.groupId, startedAt: s.startedAt, endedAt: s.endedAt, durationMs, slideCount: s.slideCount, teacher: await actorName(server, s.actorId, s.actorType) },
        lesson, group,
        stats: {
          groupSize,
          joined: participants.length,
          followed: participants.filter((p) => p.followMs > 0).length,
          avgFollowPct: participants.length ? Math.round(participants.reduce((a, p) => a + Math.min(1, p.followMs / Math.max(1, end - p.firstJoinedAt.getTime())), 0) / participants.length * 100) : 0,
          confusedTotal: confusions.reduce((a, c) => a + c._count._all, 0),
          questions: questions.length,
          questionsAnswered: questions.filter((q) => q.answeredAt).length,
        },
        participants: participants.map((p) => ({
          studentId: p.studentId, name: nameMap.get(p.studentId) || '', joinedAt: p.firstJoinedAt, lastSeenAt: p.lastSeenAt,
          late: p.firstJoinedAt.getTime() - s.startedAt.getTime() > lateMs,
          followPct: Math.round(Math.min(1, p.followMs / Math.max(1, end - p.firstJoinedAt.getTime())) * 100),
          attendance: att.get(p.studentId)?.status ?? null,
        })),
        timePerSlide: [...perSlide.entries()].map(([slide, ms]) => ({ slide, ms })).sort((a, b) => a.slide - b.slide),
        confusion: confusions.map((c) => ({ slide: c.slide, count: c._count._all })).sort((a, b) => a.slide - b.slide),
        polls: pollData,
        questions: questions.map((q) => ({ id: q.id, slide: q.slide, text: q.text, answer: q.answer, answeredAt: q.answeredAt, name: nameMap.get(q.studentId) || '' })),
        recordings: recordings.map((r) => ({ ...r, kind: r.mime.startsWith('video/') ? 'SCREEN' : 'AUDIO' })),
      },
    });
  });
}
