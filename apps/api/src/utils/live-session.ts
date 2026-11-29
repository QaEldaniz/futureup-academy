import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { LiveSession } from '@prisma/client';
import { isCourseStaff, lessonViewer } from './live-access.js';

/**
 * Shared helpers of the live-lesson routes (live.routes.ts + live-interact.routes.ts):
 * resolving a session for its staff / for a student of its group, and the SSE snapshot extensions
 * (each interactive feature adds its part of the "state" event a client receives on (re)connect).
 */

export type SnapshotCtx = { session: LiveSession; role: 'staff' | 'student'; userId: string };
type Extender = (server: FastifyInstance, ctx: SnapshotCtx) => Promise<Record<string, unknown>>;
const extenders: Extender[] = [];

export function addSnapshotExtender(fn: Extender) {
  extenders.push(fn);
}

export async function extendSnapshot(server: FastifyInstance, ctx: SnapshotCtx) {
  const parts = await Promise.all(extenders.map((fn) => fn(server, ctx).catch(() => ({}))));
  return Object.assign({}, ...parts);
}

/** Session for course staff (teacher of the course / admin). `active` = must not be ended. */
export async function staffSession(server: FastifyInstance, request: FastifyRequest, reply: FastifyReply, opts: { active?: boolean } = {}) {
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
  if (opts.active && s.endedAt) {
    reply.status(409).send({ success: false, code: 'SESSION_ENDED', message: 'The live session has ended' });
    return null;
  }
  return s;
}

/** Active session for a student of its group (enrolled, lesson open). */
export async function studentSession(server: FastifyInstance, request: FastifyRequest, reply: FastifyReply, opts: { active?: boolean } = { active: true }) {
  const { id } = request.params as { id: string };
  if (request.user.type !== 'student') {
    reply.status(403).send({ success: false, message: 'Students only' });
    return null;
  }
  const s = await server.prisma.liveSession.findUnique({ where: { id } });
  if (!s) {
    reply.status(404).send({ success: false, message: 'Session not found' });
    return null;
  }
  const lesson = await server.prisma.lesson.findUnique({ where: { id: s.lessonId }, select: { id: true, courseId: true, isPublished: true } });
  const viewer = lesson ? await lessonViewer(server, request.user, lesson) : null;
  if (!viewer || viewer.kind !== 'student' || viewer.groupId !== s.groupId) {
    reply.status(403).send({ success: false, message: 'Access denied' });
    return null;
  }
  if (opts.active !== false && s.endedAt) {
    reply.status(409).send({ success: false, code: 'SESSION_ENDED', message: 'The live session has ended' });
    return null;
  }
  return s;
}
