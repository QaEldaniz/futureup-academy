import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { Prisma } from '../db.js';
import { ApiError } from './errors.js';

/**
 * Server-to-server authentication of the LMS (apps/api → lab-api), no shared database.
 *
 *   X-Lab-Signature: sha256=<hex HMAC-SHA256(LAB_LMS_SHARED_SECRET, raw request body)>
 *
 * The JSON body carries `ts` (unix seconds) and `nonce` (16–128 chars [A-Za-z0-9_-]):
 *  1. signature (timing-safe compare) — checked first, so an unauthenticated caller cannot burn nonces;
 *  2. |now − ts| ≤ LAB_LMS_MAX_SKEW_SEC (default 120 s);
 *  3. nonce never seen before (table lab_nonces, primary key → a replay fails on insert).
 * Nonces older than twice the skew window are purged opportunistically (a replay of those fails on ts).
 */

export const SIGNATURE_HEADER = 'x-lab-signature';
const NONCE_RE = /^[A-Za-z0-9_-]{16,128}$/;

declare module 'fastify' {
  interface FastifyRequest {
    /** Raw JSON body (only inside the LMS routes scope, needed for the HMAC). */
    rawBody?: string;
  }
}

export function signBody(secret: string, rawBody: string): string {
  return `sha256=${createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')}`;
}

let lastPurge = 0;

export async function verifyLmsRequest(app: FastifyInstance, request: FastifyRequest): Promise<void> {
  const secret = app.labConfig.lmsSharedSecret;
  if (!secret) throw new ApiError(503, 'LMS_DISABLED', 'LMS integration is not configured on this stand');

  const sent = request.headers[SIGNATURE_HEADER];
  const raw = request.rawBody;
  if (typeof sent !== 'string' || typeof raw !== 'string') throw new ApiError(401, 'BAD_SIGNATURE', 'Missing signature');
  const expected = Buffer.from(signBody(secret, raw));
  const got = Buffer.from(sent.trim());
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) {
    throw new ApiError(401, 'BAD_SIGNATURE', 'Invalid signature');
  }

  const body = (request.body ?? {}) as { ts?: unknown; nonce?: unknown };
  const ts = typeof body.ts === 'number' ? body.ts : NaN;
  const skew = app.labConfig.lmsMaxSkewSec;
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > skew) {
    throw new ApiError(401, 'STALE_REQUEST', `Request timestamp is outside the allowed window (±${skew}s)`);
  }
  if (typeof body.nonce !== 'string' || !NONCE_RE.test(body.nonce)) {
    throw new ApiError(400, 'BAD_NONCE', 'nonce must be 16–128 characters [A-Za-z0-9_-]', 'nonce');
  }

  const now = Date.now();
  if (now - lastPurge > 60_000) {
    lastPurge = now;
    await app.prisma.labNonce.deleteMany({ where: { createdAt: { lt: new Date(now - 2 * skew * 1000) } } }).catch(() => undefined);
  }
  try {
    await app.prisma.labNonce.create({ data: { nonce: body.nonce } });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ApiError(401, 'REPLAYED_REQUEST', 'This nonce was already used');
    }
    throw err;
  }
}
