import type { PrismaClient, Prisma } from '@prisma/client';
import type { FastifyRequest } from 'fastify';

/**
 * Activity journal (ActivityEvent). One helper for both client batches and server-side events.
 * Never store input values / passwords / form contents here — callers pass ids and short labels only.
 */

export const MAX_STR = 300;
export const MAX_TARGET = 120;

export function clip(v: unknown, max = MAX_STR): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/[\u0000-\u001f]+/g, ' ').trim();
  if (!s) return null;
  return s.length > max ? s.slice(0, max) : s;
}

/** Keys that must never be stored in meta (defence in depth: the client already strips values). */
const FORBIDDEN_META_KEY = /pass|pwd|token|secret|otp|code|card|cvv|iban|value|input|answer|content|message|text|body|email|phone/i;

/** Shallow, size-limited copy of `meta`: primitives only, short strings, forbidden keys dropped. */
export function cleanMeta(meta: unknown): Prisma.InputJsonValue | undefined {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return undefined;
  const out: Record<string, string | number | boolean> = {};
  let n = 0;
  for (const [k, v] of Object.entries(meta as Record<string, unknown>)) {
    if (n >= 15) break;
    const key = k.slice(0, 40);
    if (FORBIDDEN_META_KEY.test(key)) continue;
    if (typeof v === 'number' && Number.isFinite(v)) out[key] = v;
    else if (typeof v === 'boolean') out[key] = v;
    else if (typeof v === 'string') out[key] = v.slice(0, 200);
    else continue;
    n++;
  }
  return n ? out : undefined;
}

export interface EventInput {
  type: string;
  path?: string | null;
  target?: string | null;
  sessionId?: string | null;
  courseId?: string | null;
  lessonId?: string | null;
  quizId?: string | null;
  assignmentId?: string | null;
  meta?: Record<string, unknown> | null;
  clientTs?: Date | null;
}

/**
 * Fire-and-forget server-side event for the authenticated user of `request`
 * (or an explicit user, e.g. right after login when request.user is not set yet).
 */
export function logServerEvent(
  prisma: PrismaClient,
  request: FastifyRequest,
  ev: EventInput,
  user?: { id: string; type: string },
) {
  const u = user || (request.user as { id?: string; type?: string } | undefined);
  if (!u?.id || !u.type) return;
  // Read-only "view as student": never record anything on behalf of the viewed student
  if ((request as any).viewAsMode && u.id === (request.user as { id?: string } | undefined)?.id) return;
  prisma.activityEvent
    .create({
      data: {
        userId: u.id,
        userType: u.type,
        source: 'server',
        type: clip(ev.type, 40) || 'server',
        path: clip(ev.path ?? request.url.split('?')[0]),
        target: clip(ev.target, MAX_TARGET),
        sessionId: clip(ev.sessionId, 64),
        courseId: clip(ev.courseId, 64),
        lessonId: clip(ev.lessonId, 64),
        quizId: clip(ev.quizId, 64),
        assignmentId: clip(ev.assignmentId, 64),
        meta: cleanMeta(ev.meta),
        ip: request.ip,
        userAgent: clip(request.headers['user-agent'], 300),
      },
    })
    .catch((err) => console.error('[EVENT LOG ERROR]', err));
}
