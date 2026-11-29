import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { anyAuth, adminOrTeacherAuth } from '../middleware/auth.middleware.js';
import { channelKey, publish, allowUserRequest } from '../utils/live-hub.js';
import { staffSession, studentSession, addSnapshotExtender } from '../utils/live-session.js';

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

  void toAll;
}
