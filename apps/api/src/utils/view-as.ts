import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

/**
 * "View as student" (read-only impersonation).
 *
 * A SUPER_ADMIN/ADMIN (any student) or a teacher (students of their own courses) gets a short-lived
 * student JWT with the claims `viewAs` + `readOnly`, stored in its own httpOnly cookie
 * (`futureup_viewas`), so the viewer's own session cookie is untouched.
 *
 * Only requests that carry the `X-View-As: <studentId>` header (sent by the browser tab opened in
 * view mode) are authenticated from that cookie — the viewer's other tabs keep their own identity.
 * In view mode every non-GET request is answered 403 { code: 'READ_ONLY_VIEW' }, admin/teacher/auth
 * endpoints are refused, and nothing is recorded on behalf of the student (events, time, progress).
 */

export const VIEW_AS_COOKIE = 'futureup_viewas';
export const VIEW_AS_HEADER = 'x-view-as';
export const VIEW_AS_TTL_SEC = 60 * 60;
export const READ_ONLY_VIEW = 'READ_ONLY_VIEW';

export interface ViewAsClaim { byId: string; byType: 'admin' | 'teacher'; byRole: string }
export interface ViewAsPayload {
  id: string; role: string; type: 'student';
  viewAs: ViewAsClaim; readOnly: true;
  iat?: number; exp?: number;
}

const IS_PROD = process.env.NODE_ENV === 'production';
export const VIEW_AS_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: IS_PROD,
  sameSite: IS_PROD ? ('strict' as const) : ('lax' as const),
  path: '/',
  maxAge: VIEW_AS_TTL_SEC,
};

/** Verified view-as payload from the cookie, or null (missing / invalid / expired / not a view-as token). */
export function readViewAsCookie(server: FastifyInstance, request: FastifyRequest): ViewAsPayload | null {
  const raw = request.cookies?.[VIEW_AS_COOKIE];
  if (!raw) return null;
  try {
    const p = server.jwt.verify<ViewAsPayload>(raw);
    if (!p || p.type !== 'student' || !p.readOnly || !p.viewAs?.byId) return null;
    return p;
  } catch {
    return null;
  }
}

/** True when this request is served in view-as mode (authenticated as the viewed student). */
export function isViewAs(request: FastifyRequest): boolean {
  return !!(request as any).viewAsMode;
}

/** Paths that keep the real (viewer's) identity even when the view-as header is sent. */
const PASS_THROUGH = ['/api/view-as/', '/api/health'];
const PASS_THROUGH_EXACT = new Set(['/api/auth/logout']);
/** Prefixes a view-as token may never reach (staff / auth APIs). */
// /api/devices: push tokens are personal — neither listed nor changed while viewing as a student
const FORBIDDEN_PREFIXES = ['/api/admin', '/api/teacher', '/api/upload', '/api/auth/', '/api/devices'];
const ALLOWED_AUTH = new Set(['/api/auth/me']);
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const tokenOf = (request: FastifyRequest): string | null => {
  const auth = request.headers.authorization;
  if (auth && /^Bearer\s+[\w-]+\.[\w-]+\.[\w-]+$/i.test(auth.trim())) return auth.trim().replace(/^Bearer\s+/i, '');
  return request.cookies?.futureup_token || null;
};

/** onRequest hook (registered after the "Bearer null" clean-up hook and before CSRF). */
export function viewAsHook(server: FastifyInstance) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const path = request.url.split('?')[0];
    const header = request.headers[VIEW_AS_HEADER];
    const headerValue = Array.isArray(header) ? header[0] : header;

    if (!headerValue || PASS_THROUGH.some((p) => path.startsWith(p)) || PASS_THROUGH_EXACT.has(path)) {
      // Normal request: a view-as token must never authenticate outside view mode
      // (e.g. copied into the main cookie or an Authorization header — it would bypass read-only).
      const tok = tokenOf(request);
      if (tok) {
        let decoded: { viewAs?: unknown } | null = null;
        try {
          decoded = server.jwt.decode<{ viewAs?: unknown }>(tok);
        } catch {
          decoded = null; // malformed token: the normal auth path answers it as before
        }
        if (decoded && decoded.viewAs) {
          return reply.status(401).send({ success: false, code: 'VIEW_AS_TOKEN_MISUSE', message: 'Unauthorized' });
        }
      }
      return;
    }

    const payload = readViewAsCookie(server, request);
    if (!payload) {
      return reply.status(401).send({ success: false, code: 'VIEW_AS_EXPIRED', message: 'View-as session expired' });
    }
    if (headerValue !== payload.id) {
      // Another view-as session was started in a different tab (one cookie per browser)
      return reply.status(409).send({ success: false, code: 'VIEW_AS_MISMATCH', message: 'Another view-as session is active' });
    }
    if (FORBIDDEN_PREFIXES.some((p) => path.startsWith(p)) && !ALLOWED_AUTH.has(path)) {
      return reply.status(403).send({ success: false, code: 'VIEW_AS_FORBIDDEN', message: 'Not available in view-as mode' });
    }
    if (!SAFE_METHODS.has(request.method)) {
      return reply.status(403).send({ success: false, code: READ_ONLY_VIEW, message: 'Read-only view: actions are disabled' });
    }
    request.headers.authorization = `Bearer ${request.cookies[VIEW_AS_COOKIE]}`;
    (request as any).viewAsMode = true;
  };
}
