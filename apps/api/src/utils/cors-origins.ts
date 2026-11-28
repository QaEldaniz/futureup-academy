/**
 * Single source of truth for allowed browser origins.
 * Used by @fastify/cors in app.ts and by routes that hijack the reply to stream
 * (they bypass the CORS plugin's onSend hook and must set the header themselves).
 */
const DEFAULT_ORIGINS = 'https://futureup.az,https://www.futureup.az,http://localhost:3000';

let cached: string[] | null = null;

export function getAllowedOrigins(): string[] {
  if (!cached) {
    cached = (process.env.CORS_ORIGINS || DEFAULT_ORIGINS)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return cached;
}

/** Origin to echo in Access-Control-Allow-Origin for a raw (hijacked) response. */
export function corsOriginFor(origin: string | undefined): string {
  const allowed = getAllowedOrigins();
  return origin && allowed.includes(origin) ? origin : allowed[0];
}
