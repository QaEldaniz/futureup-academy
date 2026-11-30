/**
 * API client of the mobile app (docs/mobile/API-CONTRACT.md).
 *
 * - Bearer auth, no cookies (credentials: 'omit'), no CSRF.
 * - Every request carries X-Client: mobile, X-App-Version and Accept-Language.
 * - On 401 the access token is refreshed ONCE for all requests in flight (single-flight):
 *   parallel 401s wait for the same POST /api/auth/refresh and are retried with the new token.
 *   A request that got 401 with a token that has already been rotated is simply retried.
 * - When the refresh token is rejected the tokens are wiped and onSessionExpired() is called.
 *   A network failure during refresh keeps the session (the user may just be offline).
 * - Errors are ApiError with a `code` (see errors.ts).
 *
 * Pure TypeScript with injected storage/fetch, so it is unit-tested without React Native.
 */
import { ApiError, parseApiError } from './errors';

export interface Tokens {
  accessToken: string;
  /** null with an API that does not issue mobile refresh tokens yet: the session then lasts one access token. */
  refreshToken: string | null;
}

export interface TokenStorage {
  load(): Promise<Tokens | null>;
  save(tokens: Tokens | null): Promise<void>;
}

export interface ApiEnvelope<T> {
  success: boolean;
  data: T;
  message?: string;
  code?: string;
  [extra: string]: unknown;
}

export interface UploadFile {
  uri: string;
  name: string;
  type: string;
}

type XhrLike = Pick<XMLHttpRequest, 'open' | 'setRequestHeader' | 'send' | 'abort' | 'status' | 'responseText'> & {
  upload: { onprogress: ((e: { loaded: number; total: number; lengthComputable: boolean }) => void) | null };
  onload: (() => void) | null;
  onerror: (() => void) | null;
  ontimeout: (() => void) | null;
  timeout: number;
};

export interface ApiClientOptions {
  baseUrl: string;
  appVersion: string;
  getLocale: () => string;
  tokens: TokenStorage;
  fetch?: typeof fetch;
  createXhr?: () => XhrLike;
  timeoutMs?: number;
  onSessionExpired?: () => void;
  onPasswordChangeRequired?: () => void;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  /** false for public endpoints (login, forgot password, app config). Default true. */
  auth?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
}

const AUTH_PATHS = ['/api/auth/unified-login', '/api/auth/refresh', '/api/auth/logout'];

export function createApiClient(opts: ApiClientOptions) {
  const doFetch = opts.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const timeoutMs = opts.timeoutMs ?? 20_000;
  let cache: Tokens | null | undefined; // undefined = not loaded from storage yet
  let refreshing: Promise<Tokens | null> | null = null;
  /** serverTime - deviceTime, from the Date header of the last response (used by the quiz timer). */
  let clockSkewMs = 0;

  async function getTokens(): Promise<Tokens | null> {
    if (cache === undefined) cache = await opts.tokens.load();
    return cache;
  }

  async function setTokens(t: Tokens | null): Promise<void> {
    cache = t;
    await opts.tokens.save(t);
  }

  function commonHeaders(): Record<string, string> {
    return {
      Accept: 'application/json',
      'X-Client': 'mobile',
      'X-App-Version': opts.appVersion,
      'Accept-Language': opts.getLocale(),
    };
  }

  function url(path: string, query?: RequestOptions['query']) {
    let u = `${opts.baseUrl}${path}`;
    if (query) {
      const qs = Object.entries(query)
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
        .join('&');
      if (qs) u += (u.includes('?') ? '&' : '?') + qs;
    }
    return u;
  }

  function noteServerTime(res: Response) {
    const d = res.headers?.get?.('date');
    if (!d) return;
    const t = Date.parse(d);
    if (Number.isFinite(t)) clockSkewMs = t - Date.now();
  }

  async function fetchWithTimeout(input: string, init: RequestInit, ms: number, signal?: AbortSignal): Promise<Response> {
    const ctrl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, ms);
    const onAbort = () => ctrl.abort();
    signal?.addEventListener?.('abort', onAbort);
    try {
      return await doFetch(input, { ...init, signal: ctrl.signal, credentials: 'omit' });
    } catch (e) {
      if (signal?.aborted) throw e;
      throw new ApiError(0, timedOut ? 'TIMEOUT' : 'NETWORK', e instanceof Error ? e.message : String(e));
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
    }
  }

  async function readJson(res: Response): Promise<unknown> {
    if (res.status === 204) return null;
    const text = await res.text().catch(() => '');
    if (!text) return null;
    try { return JSON.parse(text); } catch { return { message: text.slice(0, 200) }; }
  }

  /** One POST /api/auth/refresh with the given refresh token. */
  async function postRefresh(refreshToken: string) {
    const res = await fetchWithTimeout(url('/api/auth/refresh'), {
      method: 'POST',
      headers: { ...commonHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    }, timeoutMs);
    const body = (await readJson(res)) as { code?: string; data?: { token?: string; refreshToken?: string } } | null;
    return { res, body };
  }

  /**
   * POST /api/auth/refresh once for everybody. Resolves with new tokens, or null when the session is
   * invalid. 401 REFRESH_RACE (the same refresh token was rotated moments ago, e.g. by another
   * request of this install) is not a logout: the latest stored tokens are used, or the refresh is
   * retried once with them.
   */
  function refresh(): Promise<Tokens | null> {
    if (!refreshing) {
      refreshing = (async () => {
        const current = await getTokens();
        if (!current?.refreshToken) return null;
        let { res, body } = await postRefresh(current.refreshToken);
        if (res.status === 401 && body?.code === 'REFRESH_RACE') {
          const stored = await opts.tokens.load();
          if (stored && stored.accessToken !== current.accessToken) {
            cache = stored;
            return stored;
          }
          await new Promise((r) => setTimeout(r, 300));
          ({ res, body } = await postRefresh((stored ?? current).refreshToken ?? current.refreshToken));
        }
        if (res.ok && body?.data?.token) {
          const next: Tokens = { accessToken: body.data.token, refreshToken: body.data.refreshToken ?? current.refreshToken };
          await setTokens(next);
          return next;
        }
        if (res.status >= 500 || res.status === 429 || body?.code === 'REFRESH_RACE') throw parseApiError(res.status, body);
        return null;
      })().finally(() => { refreshing = null; });
    }
    return refreshing;
  }

  async function expireSession() {
    await getTokens();
    const had = cache; // read and clear synchronously: parallel 401s report the expiry once
    cache = null;
    await opts.tokens.save(null);
    if (had) opts.onSessionExpired?.();
  }

  async function handle<T>(res: Response): Promise<ApiEnvelope<T>> {
    noteServerTime(res);
    const body = await readJson(res);
    if (!res.ok) {
      const err = parseApiError(res.status, body);
      if (err.code === 'PASSWORD_CHANGE_REQUIRED') opts.onPasswordChangeRequired?.();
      throw err;
    }
    if (body && typeof body === 'object' && 'success' in (body as object)) return body as ApiEnvelope<T>;
    return { success: true, data: body as T };
  }

  /**
   * Sends a request; on 401 refreshes (single-flight) and retries once.
   * `send` builds the actual request for a given token (fetch or XHR upload).
   */
  async function withAuth<R extends { status: number }>(auth: boolean, path: string, send: (token: string | null) => Promise<R>): Promise<R> {
    const used = auth ? await getTokens() : null;
    let res = await send(used?.accessToken ?? null);
    if (res.status !== 401 || !auth || !used || AUTH_PATHS.includes(path)) return res;

    const latest = await getTokens();
    const next = latest && latest.accessToken !== used.accessToken ? latest : await refresh();
    if (!next) {
      await expireSession();
      throw new ApiError(401, 'SESSION_EXPIRED');
    }
    res = await send(next.accessToken);
    if (res.status === 401) {
      await expireSession();
      throw new ApiError(401, 'SESSION_EXPIRED');
    }
    return res;
  }

  async function request<T = unknown>(path: string, o: RequestOptions = {}): Promise<ApiEnvelope<T>> {
    const method = o.method ?? (o.body !== undefined ? 'POST' : 'GET');
    const res = await withAuth(o.auth !== false, path, (token) => {
      const headers: Record<string, string> = commonHeaders();
      if (o.body !== undefined) headers['Content-Type'] = 'application/json';
      if (token) headers.Authorization = `Bearer ${token}`;
      return fetchWithTimeout(url(path, o.query), {
        method,
        headers,
        body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
      }, o.timeoutMs ?? timeoutMs, o.signal);
    });
    return handle<T>(res);
  }

  /**
   * Authenticated request that returns the raw Response, for streamed bodies (AI tutor NDJSON).
   * `fetchImpl` lets the caller use a streaming fetch (expo/fetch). The timeout covers only the
   * wait for the response headers; `signal` can abort the request and the body at any time.
   * Non-2xx -> ApiError (same codes as request()).
   */
  async function requestRaw(path: string, o: RequestOptions & { fetchImpl?: typeof fetch } = {}): Promise<Response> {
    const method = o.method ?? (o.body !== undefined ? 'POST' : 'GET');
    const impl = o.fetchImpl ?? doFetch;
    const res = await withAuth(o.auth !== false, path, async (token) => {
      const headers: Record<string, string> = commonHeaders();
      if (o.body !== undefined) headers['Content-Type'] = 'application/json';
      if (token) headers.Authorization = `Bearer ${token}`;
      const ctrl = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, o.timeoutMs ?? timeoutMs);
      if (o.signal?.aborted) ctrl.abort();
      o.signal?.addEventListener?.('abort', () => ctrl.abort());
      try {
        return await impl(url(path, o.query), {
          method, headers, body: o.body !== undefined ? JSON.stringify(o.body) : undefined, signal: ctrl.signal, credentials: 'omit',
        });
      } catch (e) {
        if (o.signal?.aborted) throw e;
        throw new ApiError(0, timedOut ? 'TIMEOUT' : 'NETWORK', e instanceof Error ? e.message : String(e));
      } finally {
        clearTimeout(timer);
      }
    });
    noteServerTime(res);
    if (!res.ok) {
      const err = parseApiError(res.status, await readJson(res));
      if (err.code === 'PASSWORD_CHANGE_REQUIRED') opts.onPasswordChangeRequired?.();
      throw err;
    }
    return res;
  }

  /** Multipart upload (field `file`) with progress 0..1. Uses XHR because fetch has no upload progress. */
  async function upload<T = unknown>(path: string, file: UploadFile, onProgress?: (p: number) => void): Promise<ApiEnvelope<T>> {
    const createXhr = opts.createXhr ?? (() => new XMLHttpRequest() as unknown as XhrLike);
    const res = await withAuth(true, path, (token) => new Promise<{ status: number; text: string }>((resolve, reject) => {
      const xhr = createXhr();
      xhr.open('POST', url(path));
      const h = commonHeaders();
      for (const k of Object.keys(h)) xhr.setRequestHeader(k, h[k]);
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.timeout = 120_000;
      xhr.upload.onprogress = (e) => { if (e.lengthComputable && e.total > 0) onProgress?.(e.loaded / e.total); };
      xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText });
      xhr.onerror = () => reject(new ApiError(0, 'NETWORK'));
      xhr.ontimeout = () => reject(new ApiError(0, 'TIMEOUT'));
      const form = new FormData();
      // React Native's FormData accepts { uri, name, type } file parts
      form.append('file', file as unknown as Blob);
      xhr.send(form);
    }));
    let body: unknown = null;
    try { body = res.text ? JSON.parse(res.text) : null; } catch { body = null; }
    if (res.status < 200 || res.status >= 300) throw parseApiError(res.status, body);
    onProgress?.(1);
    return (body as ApiEnvelope<T>) ?? { success: true, data: undefined as T };
  }

  return {
    request,
    requestRaw,
    upload,
    get: <T>(path: string, o?: Omit<RequestOptions, 'method' | 'body'>) => request<T>(path, { ...o, method: 'GET' }),
    post: <T>(path: string, body?: unknown, o?: Omit<RequestOptions, 'method' | 'body'>) =>
      request<T>(path, { ...o, method: 'POST', body: body ?? {} }),
    put: <T>(path: string, body?: unknown, o?: Omit<RequestOptions, 'method' | 'body'>) =>
      request<T>(path, { ...o, method: 'PUT', body: body ?? {} }),
    del: <T>(path: string, o?: Omit<RequestOptions, 'method' | 'body'>) => request<T>(path, { ...o, method: 'DELETE' }),
    getTokens,
    setTokens,
    /** Drops the in-memory copy so the next call re-reads storage (used after logout). */
    resetCache: () => { cache = undefined; },
    get clockSkewMs() { return clockSkewMs; },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
