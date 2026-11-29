import type { FastifyInstance, FastifyRequest } from 'fastify';

const JWT_RE = /^Bearer\s+([\w-]+\.[\w-]+\.[\w-]+)$/i;

/**
 * Token of the request in the same order the auth uses (@fastify/jwt): the Authorization header
 * first (when it carries a JWT), then the auth cookie.
 */
function requestToken(req: FastifyRequest): string | undefined {
  const m = JWT_RE.exec((req.headers.authorization || '').trim());
  return m ? m[1] : req.cookies?.futureup_token;
}

/**
 * Route rate limit counted per authenticated user (not per IP: a whole class shares one school NAT).
 * @fastify/rate-limit runs before the auth preHandler, so the key verifies the token itself; requests
 * without a valid token fall back to the IP (they get 401 anyway).
 * Usage: server.post('/x', { config: { rateLimit: perUserRateLimit(server, 'uploads', 10) } }, ...)
 */
export function perUserRateLimit(server: FastifyInstance, scope: string, max: number, timeWindow = '1 minute') {
  return {
    max,
    timeWindow,
    keyGenerator: (req: FastifyRequest) => {
      try {
        const token = requestToken(req);
        const p = token ? server.jwt.verify<{ id: string; type: string }>(token) : null;
        if (p?.id) return `${scope}:${p.type}:${p.id}`;
      } catch { /* invalid / expired token */ }
      return `${scope}:ip:${req.ip}`;
    },
  };
}

/**
 * Small in-memory fixed-window counter (per API process) for limits whose key is only known after
 * the body is parsed, e.g. login attempts per account e-mail. Returns false when over the limit.
 */
export function createAttemptLimiter(max: number, windowMs: number) {
  const buckets = new Map<string, { start: number; count: number }>();
  return {
    take(key: string, now = Date.now()): boolean {
      let b = buckets.get(key);
      if (!b || now - b.start >= windowMs) {
        b = { start: now, count: 0 };
        buckets.set(key, b);
        if (buckets.size > 10_000) {
          for (const [k, v] of buckets) if (now - v.start >= windowMs) buckets.delete(k);
        }
      }
      b.count++;
      return b.count <= max;
    },
    reset() { buckets.clear(); },
  };
}
