import type { FastifyInstance, FastifyRequest } from 'fastify';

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
        const token = req.cookies?.futureup_token || req.headers.authorization?.replace(/^Bearer\s+/i, '');
        const p = token ? server.jwt.verify<{ id: string; type: string }>(token) : null;
        if (p?.id) return `${scope}:${p.type}:${p.id}`;
      } catch { /* invalid / expired token */ }
      return `${scope}:ip:${req.ip}`;
    },
  };
}
