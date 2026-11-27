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
 *   - on 401, refreshes the session once via /api/auth/refresh and retries.
 * Non-API URLs are passed straight through to `fetch`.
 */

const MUTATING = ['POST', 'PUT', 'PATCH', 'DELETE'];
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

    const method = (init.method || 'GET').toUpperCase();
    if (MUTATING.includes(method) && !headers.has('X-CSRF-Token')) {
      const csrf = csrfToken();
      if (csrf) headers.set('X-CSRF-Token', csrf);
    }
    return { ...init, headers, credentials: 'include' };
  };

  const res = await fetch(input, build());
  if (res.status !== 401 || url.includes('/api/auth/')) return res;

  // Access token (15 min) expired — refresh once, then retry with fresh cookies/CSRF.
  return (await refreshSession(url)) ? fetch(input, build()) : res;
}
