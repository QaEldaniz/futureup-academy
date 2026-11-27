import type { FastifyInstance } from 'fastify';

/** Account secrets that must never leave the API, at any nesting depth. */
const SECRET_KEYS = new Set(['password', 'failedLoginAttempts', 'lockedUntil']);

export function stripSecrets<T>(value: T): T {
  if (Array.isArray(value)) return value.map(stripSecrets) as unknown as T;
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (!SECRET_KEYS.has(k)) out[k] = stripSecrets(v);
    }
    return out as T;
  }
  return value;
}

/** Strip secrets from every JSON response of the routes registered in this (encapsulated) plugin. */
export function stripSecretsFromResponses(server: FastifyInstance) {
  server.addHook('preSerialization', async (_request, _reply, payload) => stripSecrets(payload));
}
