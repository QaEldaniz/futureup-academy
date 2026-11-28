/**
 * Drop-in replacement for `fetch` for calls to our own API.
 *
 * Auth lives in the httpOnly `futureup_token` cookie (see stores/auth.ts), but many
 * LMS/admin pages still build `Authorization: Bearer ${token}` by hand and call raw
 * `fetch`. That sent `Bearer null` (the API then rejects the request with 401) and
 * skipped the CSRF header (mutations rejected with 403). This wrapper keeps the exact
 * `fetch` signature and return value, and for API URLs only:
 *   - drops an Authorization header that isn't a real JWT (so the cookie is used),
 *   - sends cookies (credentials: 'include'),
 *   - adds X-CSRF-Token on POST/PUT/PATCH/DELETE (double-submit cookie),
 *   - on 401, refreshes the session once via /api/auth/refresh and retries,
 *   - on 403 PASSWORD_CHANGE_REQUIRED (temporary password not changed yet), sends the
 *     browser to the change-password page.
 * Non-API URLs are passed straight through to `fetch`.
 */

import { viewAsHeaderFor, VIEW_AS_HEADER, noteViewAsResponse, isViewAsTab } from './view-as';

export const CHANGE_PASSWORD_PATH = '/lms/change-password';
export const PASSWORD_CHANGE_REQUIRED = 'PASSWORD_CHANGE_REQUIRED';

/** Redirect to the change-password page (no-op on the server or when already there). */
export function redirectToChangePassword() {
  if (typeof window === 'undefined') return;
  if (window.location.pathname.startsWith(CHANGE_PASSWORD_PATH)) return;
  window.location.href = CHANGE_PASSWORD_PATH;
}

/** If `res` is the API's 403 PASSWORD_CHANGE_REQUIRED, redirect. The response body stays readable. */
async function handlePasswordChangeRequired(res: Response): Promise<void> {
  if (res.status !== 403) return;
  try {
    const body = await res.clone().json();
    if (body?.code === PASSWORD_CHANGE_REQUIRED) redirectToChangePassword();
  } catch {
    /* not JSON — ignore */
  }
}

const MUTATING = ['POST', 'PUT', 'PATCH', 'DELETE'];
const NO_REFRESH = [
  '/api/auth/login', '/api/auth/unified-login', '/api/auth/teacher/login', '/api/auth/refresh',
  '/api/auth/logout', '/api/auth/register', '/api/auth/student/register', '/api/auth/parent/register',
  '/api/auth/verify-email', '/api/auth/resend-code', '/api/auth/forgot-password', '/api/auth/reset-password',
];
const isJwt = (v: string) => /^[\w-]+\.[\w-]+\.[\w-]+$/.test(v);

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function csrfToken(): string | null {
  if (typeof document === 'undefined') return null;
  const m = document.cookie.match(/(?:^|;\s*)futureup_csrf=([^;]+)/);
  return m ? m[1] : null;
}

let refreshing: Promise<boolean> | null = null;
function refreshSession(apiUrl: string): Promise<boolean> {
  if (!refreshing) {
    const base = apiUrl.slice(0, apiUrl.indexOf('/api/'));
    refreshing = fetch(`${base}/api/auth/refresh`, { method: 'POST', credentials: 'include' })
      .then((r) => r.ok)
      .catch(() => false)
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
}

export async function authFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = urlOf(input);
  if (!url.includes('/api/')) return fetch(input, init);

  const build = (): RequestInit => {
    const headers = new Headers(init.headers);
    const auth = headers.get('Authorization');
    if (auth && !isJwt(auth.replace(/^Bearer\s+/i, '').trim())) headers.delete('Authorization');

    // "View as student" tab: the API authenticates this tab from the view-as cookie
    const viewAs = viewAsHeaderFor(url);
    if (viewAs) headers.set(VIEW_AS_HEADER, viewAs);

    const method = (init.method || 'GET').toUpperCase();
    if (MUTATING.includes(method) && !headers.has('X-CSRF-Token')) {
      const csrf = csrfToken();
      if (csrf) headers.set('X-CSRF-Token', csrf);
    }
    return { ...init, headers, credentials: 'include' };
  };

  const res = await fetch(input, build());
  if (isViewAsTab()) {
    // Read-only view: no password-change redirect, no session refresh (the viewer's session is not used here)
    await noteViewAsResponse(res);
    return res;
  }
  await handlePasswordChangeRequired(res);
  // Login/refresh/logout must not trigger a refresh; /api/auth/me and /api/auth/change-password may.
  if (res.status !== 401 || NO_REFRESH.some((p) => url.includes(p))) return res;

  // Access token (15 min) expired — refresh once, then retry with fresh cookies/CSRF.
  if (!(await refreshSession(url))) return res;
  const retried = await fetch(input, build());
  await handlePasswordChangeRequired(retried);
  return retried;
}
