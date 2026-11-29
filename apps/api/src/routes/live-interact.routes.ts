import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { anyAuth, adminOrTeacherAuth } from '../middleware/auth.middleware.js';
import { channelKey, publish, allowUserRequest } from '../utils/live-hub.js';
import { staffSession, studentSession, addSnapshotExtender } from '../utils/live-session.js';
import { awardXP } from '../utils/gamification.js';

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
}
