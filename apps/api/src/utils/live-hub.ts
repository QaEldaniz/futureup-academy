import type { FastifyReply, FastifyRequest } from 'fastify';
import { corsOriginFor } from './cors-origins.js';

/**
 * In-memory pub/sub for live lessons (the API runs as a single pm2 process).
 * One SSE connection per viewer; a channel = one lesson + one group ("lesson:<lessonId>:<groupId>").
 * The durable state (current slide, started/ended) lives in LiveSession, so after a restart clients
 * reconnect (EventSource-style retry) and get a fresh snapshot.
 *
 * Proxies: nginx must not buffer this response (X-Accel-Buffering: no + proxy_buffering off for /api/live/),
 * and a comment line is sent every 20 s so Cloudflare / nginx idle timeouts never close a quiet stream.
 */

export interface LiveClient {
  id: number;
  userId: string;
  userType: 'admin' | 'teacher' | 'student' | 'parent';
  /** "staff" (teacher/admin of the course) or "student" */
  role: 'staff' | 'student';
  name?: string;
  joinedAt: number;
  send: (event: string, data: unknown) => void;
  close: () => void;
}

const HEARTBEAT_MS = 20_000;
const channels = new Map<string, Set<LiveClient>>();
let nextId = 1;

export const channelKey = (lessonId: string, groupId: string) => `lesson:${lessonId}:${groupId}`;

export function publish(channel: string, event: string, data: unknown, filter?: (c: LiveClient) => boolean) {
  const set = channels.get(channel);
  if (!set) return 0;
  let n = 0;
  for (const c of set) {
    if (filter && !filter(c)) continue;
    c.send(event, data);
    n++;
  }
  return n;
}

export function clientsOf(channel: string): LiveClient[] {
  return [...(channels.get(channel) || [])];
}

/** Distinct students currently connected to the channel. */
export function studentPresence(channel: string) {
  const byUser = new Map<string, LiveClient>();
  for (const c of channels.get(channel) || []) if (c.role === 'student' && !byUser.has(c.userId)) byUser.set(c.userId, c);
  return [...byUser.values()];
}

type PresenceListener = (channel: string, client: LiveClient, joined: boolean) => void;
const presenceListeners: PresenceListener[] = [];
export function onPresence(fn: PresenceListener) {
  presenceListeners.push(fn);
}

/**
 * Turns the request into an SSE stream. `snapshot` is sent first (event "state").
 * The reply is hijacked: Fastify hooks no longer run, so CORS headers already set on the reply are copied.
 */
export function openStream(
  request: FastifyRequest,
  reply: FastifyReply,
  channel: string,
  who: Omit<LiveClient, 'id' | 'send' | 'close' | 'joinedAt'>,
  snapshot: unknown,
): LiveClient {
  const res = reply.raw;
  const headers: Record<string, string | number | string[]> = {};
  // Copy headers already set on the reply, except CORS ones (set explicitly below, case-insensitive duplicates break CORS)
  for (const [k, v] of Object.entries(reply.getHeaders())) {
    if (v !== undefined && !k.toLowerCase().startsWith('access-control-') && k.toLowerCase() !== 'vary') headers[k] = v as string;
  }
  reply.hijack();
  res.writeHead(200, {
    ...headers,
    'Access-Control-Allow-Origin': corsOriginFor(request.headers.origin),
    'Access-Control-Allow-Credentials': 'true',
    Vary: 'Origin',
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 3000\n\n');

  let open = true;
  const client: LiveClient = {
    ...who,
    id: nextId++,
    joinedAt: Date.now(),
    send(event, data) {
      if (!open) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    close() {
      if (!open) return;
      cleanup();
      res.end();
    },
  };
  const hb = setInterval(() => open && res.write(`: hb ${Date.now()}\n\n`), HEARTBEAT_MS);
  let set = channels.get(channel);
  if (!set) channels.set(channel, (set = new Set()));
  set.add(client);

  function cleanup() {
    if (!open) return;
    open = false;
    clearInterval(hb);
    const s = channels.get(channel);
    if (s) {
      s.delete(client);
      if (!s.size) channels.delete(channel);
    }
    for (const fn of presenceListeners) {
      try { fn(channel, client, false); } catch (err) { request.log.warn({ err }, 'live presence listener failed'); }
    }
  }
  request.raw.on('close', cleanup);
  res.on('error', cleanup);

  client.send('state', snapshot);
  for (const fn of presenceListeners) {
    try { fn(channel, client, true); } catch (err) { request.log.warn({ err }, 'live presence listener failed'); }
  }
  return client;
}

/** Closes every stream (graceful shutdown). */
export function closeAll() {
  for (const set of channels.values()) for (const c of [...set]) c.close();
}

// ---------------------------------------------------------------------------------------------
// Per-user rate limit for /api/live/* (the global per-IP limit is lifted there: a whole classroom
// may share one public IP). Token bucket keyed by the authenticated user id.
// ---------------------------------------------------------------------------------------------
const buckets = new Map<string, { tokens: number; at: number }>();
export function allowUserRequest(key: string, ratePerSec: number, burst: number): boolean {
  const now = Date.now();
  const b = buckets.get(key) || { tokens: burst, at: now };
  b.tokens = Math.min(burst, b.tokens + ((now - b.at) / 1000) * ratePerSec);
  b.at = now;
  if (b.tokens < 1) {
    buckets.set(key, b);
    return false;
  }
  b.tokens -= 1;
  buckets.set(key, b);
  if (buckets.size > 20_000) {
    for (const [k, v] of buckets) if (now - v.at > 60_000) buckets.delete(k);
  }
  return true;
}
