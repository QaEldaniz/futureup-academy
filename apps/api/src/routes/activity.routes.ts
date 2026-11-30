import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Prisma } from '@prisma/client';
import { studentAuth, anyAuth, adminAuth, adminOrTeacherAuth, parentAuth } from '../middleware/auth.middleware.js';
import {
  ACTIVITY_SECTIONS, MAX_SECONDS_PER_PING, MIN_PING_INTERVAL_SEC,
  bakuDay, asApMap, addAp, activityReport, teacherHasStudent, bakuDateString,
} from '../utils/activity.js';
import { clip, cleanMeta, MAX_TARGET } from '../utils/events.js';
import { recordStudySafe, isStudySection } from '../utils/habit.js';
import { perUserRateLimit } from '../utils/rate-limit.js';

/** Event types a browser may send. Server-only types (login, quiz_start, ...) cannot be spoofed. */
const CLIENT_EVENT_TYPES = new Set([
  'page_view', 'click', 'submit', 'video', 'download', 'copy', 'focus', 'blur', 'visibility',
  'error', 'material_open', 'presentation_open', 'link_open',
]);
const MAX_EVENTS_PER_REQUEST = 100;
/** Per-user budget of client events (sliding 10-minute window, in memory per API process). */
const USER_EVENT_BUDGET = 1500;
const USER_EVENT_WINDOW_MS = 10 * 60_000;
const eventBudget = new Map<string, { start: number; count: number }>();

function takeBudget(userId: string, n: number): number {
  const now = Date.now();
  let b = eventBudget.get(userId);
  if (!b || now - b.start > USER_EVENT_WINDOW_MS) {
    b = { start: now, count: 0 };
    eventBudget.set(userId, b);
    if (eventBudget.size > 5000) {
      for (const [k, v] of eventBudget) if (now - v.start > USER_EVENT_WINDOW_MS) eventBudget.delete(k);
    }
  }
  const allowed = Math.max(0, Math.min(n, USER_EVENT_BUDGET - b.count));
  b.count += allowed;
  return allowed;
}

const toInt = (v: unknown) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/**
 * Admin: any user. Teacher: only students enrolled in one of their courses.
 * Returns true when access is allowed; otherwise sends 403 and returns false.
 */
async function canViewUser(
  server: FastifyInstance, request: FastifyRequest, reply: FastifyReply, userId: string, userType: string,
) {
  if (request.user.type === 'admin') return true;
  if (request.user.type === 'teacher' && userType === 'student' && await teacherHasStudent(server.prisma, request.user.id, userId)) {
    return true;
  }
  reply.status(403).send({ success: false, message: 'Not your student' });
  return false;
}

function parseRange(q: { from?: string; to?: string; days?: string }) {
  const days = Math.min(365, Math.max(1, parseInt(q.days || '30', 10) || 30));
  const from = q.from && !isNaN(Date.parse(q.from)) ? new Date(q.from) : new Date(Date.now() - days * 86400_000);
  const to = q.to && !isNaN(Date.parse(q.to)) ? new Date(q.to) : new Date();
  // a bare date "to" means the whole day
  if (q.to && /^\d{4}-\d{2}-\d{2}$/.test(q.to)) to.setUTCHours(23, 59, 59, 999);
  return { from, to };
}

function eventWhere(userId: string, userType: string, q: Record<string, string | undefined>): Prisma.ActivityEventWhereInput {
  const { from, to } = parseRange(q);
  const where: Prisma.ActivityEventWhereInput = { userId, userType, createdAt: { gte: from, lte: to } };
  if (q.type) where.type = { in: q.type.split(',').map((s) => s.trim()).filter(Boolean) };
  if (q.courseId) where.courseId = q.courseId;
  if (q.lessonId) where.lessonId = q.lessonId;
  if (q.source === 'client' || q.source === 'server') where.source = q.source;
  return where;
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function activityRoutes(server: FastifyInstance) {
  // ==========================================
  // TIME ON SITE (students)
  // ==========================================

  // POST /student/activity/ping — credit time spent in the LMS
  // body: { activeSeconds, passiveSeconds, section, courseId?, lessonId? } (legacy { seconds } = active)
  // Server caps active+passive at 75 s per ping, and never credits more than the wall-clock time
  // since the previous ping when pings come faster than every 45 s (spam / several open tabs).
  // The credited time is also added to webSeconds or mobileSeconds (X-Client: mobile = the mobile app).
  server.post('/student/activity/ping', {
    preHandler: [studentAuth],
    // per student, not per IP: a whole class pings from one school NAT
    config: { rateLimit: perUserRateLimit(server, 'activity-ping', 20) },
  }, async (request, reply) => {
    const studentId = request.user.id;
    const body = (request.body || {}) as {
      activeSeconds?: number; passiveSeconds?: number; seconds?: number;
      section?: string; courseId?: string; lessonId?: string;
    };
    let active = toInt(body.activeSeconds ?? body.seconds);
    let passive = toInt(body.passiveSeconds);
    const section = ACTIVITY_SECTIONS.includes(body.section as any) ? body.section! : 'other';

    let courseId: string | null = null;
    if (body.courseId) {
      const enr = await server.prisma.studentCourse.findUnique({
        where: { studentId_courseId: { studentId, courseId: String(body.courseId) } },
        select: { courseId: true },
      });
      courseId = enr ? enr.courseId : null;
    }

    const now = new Date();
    const date = bakuDay(now);
    // Website vs mobile app (the Expo app sends X-Client: mobile on every request)
    const mobile = String(request.headers['x-client'] || '').trim().toLowerCase() === 'mobile';

    const result = await server.prisma.$transaction(async (tx) => {
      // Serialise pings of one student (several tabs) so the interval check can't be raced.
      await tx.$queryRaw`SELECT id FROM "students" WHERE id = ${studentId} FOR UPDATE`;
      const latest = await tx.studentActivity.findFirst({
        where: { studentId, lastPingAt: { not: null } },
        orderBy: { lastPingAt: 'desc' },
        select: { lastPingAt: true },
      });
      const elapsed = latest?.lastPingAt ? (now.getTime() - latest.lastPingAt.getTime()) / 1000 : Infinity;
      const cap = elapsed < MIN_PING_INTERVAL_SEC ? Math.max(0, Math.floor(elapsed)) : MAX_SECONDS_PER_PING;
      active = Math.min(active, cap);
      passive = Math.min(passive, cap - active);

      const row = await tx.studentActivity.findUnique({ where: { studentId_date: { studentId, date } } });
      if (active + passive === 0) {
        return { credited: { active: 0, passive: 0 }, throttled: elapsed < MIN_PING_INTERVAL_SEC, row };
      }
      const pages = asApMap(row?.pages);
      addAp(pages, section, active, passive);
      const courses = asApMap(row?.courses);
      if (courseId) addAp(courses, courseId, active, passive);

      const credited = active + passive;
      const client = mobile
        ? { mobileSeconds: credited, lastMobileAt: now }
        : { webSeconds: credited, lastWebAt: now };
      const saved = await tx.studentActivity.upsert({
        where: { studentId_date: { studentId, date } },
        create: {
          studentId, date, activeSeconds: active, passiveSeconds: passive, lastPingAt: now,
          ...client,
          pages, courses: courseId ? courses : undefined,
        },
        update: {
          activeSeconds: { increment: active },
          passiveSeconds: { increment: passive },
          ...(mobile
            ? { mobileSeconds: { increment: credited }, lastMobileAt: now }
            : { webSeconds: { increment: credited }, lastWebAt: now }),
          lastPingAt: now,
          pages,
          ...(courseId ? { courses } : {}),
        },
      });
      return { credited: { active, passive }, throttled: false, row: saved };
    });

    // Daily goal / streak: credited time counts as study (not the dashboard)
    const studied = result.credited.active + result.credited.passive;
    if (studied > 0 && isStudySection(body.section)) {
      await recordStudySafe(server.prisma, studentId, { seconds: studied }, request.log);
    }

    return reply.send({
      success: true,
      data: {
        date: bakuDateString(now),
        credited: result.credited,
        throttled: result.throttled,
        today: {
          active: result.row?.activeSeconds || 0,
          passive: result.row?.passiveSeconds || 0,
        },
      },
    });
  });

  // GET /activity/students/:studentId — time-on-site report (admin; teacher for own students)
  server.get('/activity/students/:studentId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { studentId } = request.params as { studentId: string };
    if (!(await canViewUser(server, request, reply, studentId, 'student'))) return;
    const report = await activityReport(server.prisma, studentId);
    if (request.user.type === 'teacher') {
      const tcs = await server.prisma.teacherCourse.findMany({ where: { teacherId: request.user.id }, select: { courseId: true } });
      const mine = new Set(tcs.map((t) => t.courseId));
      report.courses = report.courses.filter((c) => mine.has(c.courseId));
    }
    return reply.send({ success: true, data: report });
  });

  // GET /parent/children/:studentId/activity — compact time report for a parent
  server.get('/parent/children/:studentId/activity', { preHandler: [parentAuth] }, async (request, reply) => {
    const { studentId } = request.params as { studentId: string };
    const link = await server.prisma.studentParent.findFirst({ where: { parentId: request.user.id, studentId } });
    if (!link) return reply.status(403).send({ success: false, message: 'Not your child' });
    const r = await activityReport(server.prisma, studentId);
    return reply.send({
      success: true,
      data: { today: r.today, last7: r.last7, last30: r.last30, lastSeenAt: r.lastSeenAt, daily: r.daily.slice(-7) },
    });
  });

  // ==========================================
  // ACTIVITY JOURNAL (all authenticated users)
  // ==========================================

  // POST /activity/events — batch of client events { sessionId, events: [{type, path, target, ...}] }
  server.post('/activity/events', {
    preHandler: [anyAuth],
    config: { rateLimit: perUserRateLimit(server, 'activity-events', 30) },
    bodyLimit: 256 * 1024,
  }, async (request, reply) => {
    const { id: userId, type: userType } = request.user;
    const body = (request.body || {}) as { sessionId?: string; events?: any[] };
    if (!Array.isArray(body.events)) {
      return reply.status(400).send({ success: false, message: 'events must be an array' });
    }
    if (body.events.length > MAX_EVENTS_PER_REQUEST) {
      return reply.status(400).send({ success: false, message: `At most ${MAX_EVENTS_PER_REQUEST} events per request` });
    }
    const valid = body.events.filter((e) => e && typeof e === 'object' && CLIENT_EVENT_TYPES.has(e.type));
    const allowed = takeBudget(userId, valid.length);
    const now = Date.now();
    const ua = clip(request.headers['user-agent'], 300);
    const sessionId = clip(body.sessionId, 64);

    const data: Prisma.ActivityEventCreateManyInput[] = valid.slice(0, allowed).map((e) => {
      const ts = e.ts ? Date.parse(e.ts) : NaN;
      return {
        userId,
        userType,
        source: 'client',
        sessionId: clip(e.sessionId, 64) || sessionId,
        type: e.type,
        path: clip(e.path),
        target: clip(e.target, MAX_TARGET),
        courseId: clip(e.courseId, 64),
        lessonId: clip(e.lessonId, 64),
        quizId: clip(e.quizId, 64),
        assignmentId: clip(e.assignmentId, 64),
        meta: cleanMeta(e.meta),
        clientTs: Number.isFinite(ts) && Math.abs(ts - now) < 86400_000 ? new Date(ts) : null,
        ip: request.ip,
        userAgent: ua,
      };
    });
    if (data.length) await server.prisma.activityEvent.createMany({ data });

    return reply.send({
      success: true,
      data: { accepted: data.length, rejected: body.events.length - data.length, throttled: valid.length - allowed },
    });
  });

  // GET /activity/users/:userId/events?userType=student&days|from|to&type=a,b&courseId&lessonId&page&limit
  server.get('/activity/users/:userId/events', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { userId } = request.params as { userId: string };
    const q = request.query as Record<string, string | undefined>;
    const userType = q.userType || 'student';
    if (!(await canViewUser(server, request, reply, userId, userType))) return;

    const page = Math.max(1, parseInt(q.page || '1', 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(q.limit || '50', 10) || 50));
    const where = eventWhere(userId, userType, q);
    const [rows, total] = await Promise.all([
      server.prisma.activityEvent.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true, type: true, source: true, sessionId: true, path: true, target: true,
          courseId: true, lessonId: true, quizId: true, assignmentId: true, meta: true, clientTs: true, createdAt: true,
          ...(request.user.type === 'admin' ? { ip: true, userAgent: true } : {}),
        },
      }),
      server.prisma.activityEvent.count({ where }),
    ]);
    return reply.send({ success: true, data: rows, total, page, limit, totalPages: Math.ceil(total / limit) });
  });

  // GET /activity/users/:userId/events.csv — CSV export (admin only, max 50 000 rows)
  server.get('/activity/users/:userId/events.csv', { preHandler: [adminAuth] }, async (request, reply) => {
    const { userId } = request.params as { userId: string };
    const q = request.query as Record<string, string | undefined>;
    const userType = q.userType || 'student';
    const rows = await server.prisma.activityEvent.findMany({
      where: eventWhere(userId, userType, q),
      orderBy: { createdAt: 'asc' },
      take: 50_000,
    });
    const header = ['createdAt', 'clientTs', 'type', 'source', 'sessionId', 'path', 'target', 'courseId', 'lessonId', 'quizId', 'assignmentId', 'meta', 'ip', 'userAgent'];
    const lines = [header.join(',')].concat(rows.map((r) => header.map((h) => {
      const v = (r as any)[h];
      return csvCell(v instanceof Date ? v.toISOString() : v);
    }).join(',')));
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="activity-${userType}-${userId}.csv"`);
    return reply.send('﻿' + lines.join('\n'));
  });

  // GET /activity/users/:userId/summary?userType=student&days=30 — timeline by day + aggregates
  server.get('/activity/users/:userId/summary', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { userId } = request.params as { userId: string };
    const q = request.query as Record<string, string | undefined>;
    const userType = q.userType || 'student';
    if (!(await canViewUser(server, request, reply, userId, userType))) return;

    const where = eventWhere(userId, userType, { days: q.days || '30', from: q.from, to: q.to });
    const events = await server.prisma.activityEvent.findMany({
      where,
      orderBy: { createdAt: 'asc' },
      take: 20_000,
      select: { type: true, sessionId: true, path: true, target: true, lessonId: true, quizId: true, meta: true, createdAt: true },
    });

    const byType: Record<string, number> = {};
    const pages = new Map<string, number>();
    const lessonCounts = new Map<string, number>();
    const sessions = new Set<string>();
    const errors: Array<{ at: Date; target: string | null; path: string | null }> = [];
    const days = new Map<string, {
      date: string; events: number; sessions: Set<string>; pageViews: number; clicks: number;
      quiz: number; ai: number; lessons: number; errors: number; firstAt: Date; lastAt: Date;
    }>();

    for (const e of events) {
      byType[e.type] = (byType[e.type] || 0) + 1;
      if (e.sessionId) sessions.add(e.sessionId);
      if (e.type === 'page_view' && e.path) pages.set(e.path, (pages.get(e.path) || 0) + 1);
      if (e.lessonId && (e.type === 'page_view' || e.type === 'lesson_view')) {
        lessonCounts.set(e.lessonId, (lessonCounts.get(e.lessonId) || 0) + 1);
      }
      if (e.type === 'error') errors.push({ at: e.createdAt, target: e.target, path: e.path });
      const key = bakuDateString(e.createdAt);
      let d = days.get(key);
      if (!d) {
        d = { date: key, events: 0, sessions: new Set(), pageViews: 0, clicks: 0, quiz: 0, ai: 0, lessons: 0, errors: 0, firstAt: e.createdAt, lastAt: e.createdAt };
        days.set(key, d);
      }
      d.events++;
      d.lastAt = e.createdAt;
      if (e.sessionId) d.sessions.add(e.sessionId);
      if (e.type === 'page_view') d.pageViews++;
      if (e.type === 'click') d.clicks++;
      if (e.type.startsWith('quiz_')) d.quiz++;
      if (e.type === 'ai_message') d.ai++;
      if (e.type === 'lesson_view') d.lessons++;
      if (e.type === 'error') d.errors++;
    }

    const lessonIds = [...lessonCounts.keys()];
    const lessons = lessonIds.length
      ? await server.prisma.lesson.findMany({ where: { id: { in: lessonIds } }, select: { id: true, titleAz: true, titleRu: true, titleEn: true, courseId: true } })
      : [];
    const lessonMap = new Map(lessons.map((l) => [l.id, l]));

    return reply.send({
      success: true,
      data: {
        from: (where.createdAt as any).gte,
        to: (where.createdAt as any).lte,
        totalEvents: events.length,
        truncated: events.length >= 20_000,
        sessions: sessions.size,
        byType,
        topPages: [...pages.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([path, count]) => ({ path, count })),
        topLessons: [...lessonCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)
          .map(([lessonId, count]) => ({ lessonId, lesson: lessonMap.get(lessonId) || null, count })),
        errors: errors.slice(-20).reverse(),
        days: [...days.values()].reverse().map((d) => ({ ...d, sessions: d.sessions.size })),
      },
    });
  });
}

