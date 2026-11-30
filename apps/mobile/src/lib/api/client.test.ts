import { createApiClient, type Tokens, type TokenStorage } from './client';
import { ApiError } from './errors';

type Handler = (url: string, init: RequestInit) => { status: number; body?: unknown } | Promise<{ status: number; body?: unknown }>;

function jsonResponse(status: number, body?: unknown): Response {
  const text = body === undefined ? '' : JSON.stringify(body);
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (h: string) => (h.toLowerCase() === 'date' ? new Date(Date.now() + 5000).toUTCString() : null) },
    text: async () => text,
  } as unknown as Response;
}

function memoryTokens(initial: Tokens | null) {
  let tokens = initial;
  const saves: (Tokens | null)[] = [];
  const storage: TokenStorage = {
    load: async () => tokens,
    save: async (t) => { tokens = t; saves.push(t); },
  };
  return { storage, saves, current: () => tokens };
}

function setup(initial: Tokens | null, handler: Handler) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = jest.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = await handler(url, init);
    return jsonResponse(r.status, r.body);
  });
  const tokens = memoryTokens(initial);
  const onSessionExpired = jest.fn();
  const onPasswordChangeRequired = jest.fn();
  const client = createApiClient({
    baseUrl: 'https://api.test',
    appVersion: '1.2.3',
    getLocale: () => 'ru',
    tokens: tokens.storage,
    fetch: fetchImpl as unknown as typeof fetch,
    onSessionExpired,
    onPasswordChangeRequired,
  });
  return { client, calls, tokens, onSessionExpired, onPasswordChangeRequired };
}

const header = (init: RequestInit, name: string) => (init.headers as Record<string, string>)[name];
const refreshCalls = (calls: { url: string }[]) => calls.filter((c) => c.url.endsWith('/api/auth/refresh'));

describe('api client', () => {
  it('sends the mobile headers and the bearer token, never cookies', async () => {
    const { client, calls } = setup({ accessToken: 'A1', refreshToken: 'R1' }, () => ({ status: 200, body: { success: true, data: { ok: 1 } } }));
    const res = await client.get<{ ok: number }>('/api/student/courses', { query: { page: 2, empty: undefined } });
    expect(res.data).toEqual({ ok: 1 });
    expect(calls[0].url).toBe('https://api.test/api/student/courses?page=2');
    expect(header(calls[0].init, 'X-Client')).toBe('mobile');
    expect(header(calls[0].init, 'X-App-Version')).toBe('1.2.3');
    expect(header(calls[0].init, 'Accept-Language')).toBe('ru');
    expect(header(calls[0].init, 'Authorization')).toBe('Bearer A1');
    expect(calls[0].init.credentials).toBe('omit');
  });

  it('refreshes once for many parallel 401s and retries every request with the new token', async () => {
    let refreshes = 0;
    const { client, calls, tokens } = setup({ accessToken: 'OLD', refreshToken: 'R1' }, async (url, init) => {
      if (url.endsWith('/api/auth/refresh')) {
        refreshes++;
        expect(JSON.parse(String(init.body))).toEqual({ refreshToken: 'R1' });
        await new Promise((r) => setTimeout(r, 10));
        return { status: 200, body: { success: true, data: { token: 'NEW', refreshToken: 'R2', expiresIn: 900 } } };
      }
      return header(init, 'Authorization') === 'Bearer NEW'
        ? { status: 200, body: { success: true, data: url } }
        : { status: 401, body: { success: false, message: 'Unauthorized' } };
    });

    const results = await Promise.all([
      client.get('/api/a'), client.get('/api/b'), client.get('/api/c'), client.post('/api/d', { x: 1 }),
    ]);
    expect(refreshes).toBe(1);
    expect(refreshCalls(calls)).toHaveLength(1);
    expect(results.map((r) => r.data)).toEqual(['https://api.test/api/a', 'https://api.test/api/b', 'https://api.test/api/c', 'https://api.test/api/d']);
    expect(tokens.current()).toEqual({ accessToken: 'NEW', refreshToken: 'R2' });
  });

  it('retries without refreshing when the token was already rotated by another request', async () => {
    let refreshes = 0;
    const { client, calls } = setup({ accessToken: 'OLD', refreshToken: 'R1' }, (url, init) => {
      if (url.endsWith('/refresh')) { refreshes++; return { status: 200, body: { success: true, data: { token: 'NEW', refreshToken: 'R2' } } }; }
      return header(init, 'Authorization') === 'Bearer NEW' ? { status: 200, body: { success: true, data: 1 } } : { status: 401 };
    });
    await client.get('/api/first'); // triggers the refresh
    await client.setTokens({ accessToken: 'NEW', refreshToken: 'R2' });
    await client.get('/api/second');
    expect(refreshes).toBe(1);
    expect(header(calls[calls.length - 1].init, 'Authorization')).toBe('Bearer NEW');
  });

  it('wipes the session and reports SESSION_EXPIRED when the refresh token is rejected', async () => {
    const { client, tokens, onSessionExpired } = setup({ accessToken: 'OLD', refreshToken: 'BAD' }, (url) =>
      url.endsWith('/refresh') ? { status: 401, body: { success: false, message: 'Invalid refresh token' } } : { status: 401 });
    const errs = await Promise.all([client.get('/api/a').catch((e) => e), client.get('/api/b').catch((e) => e)]);
    for (const e of errs) {
      expect(e).toBeInstanceOf(ApiError);
      expect(e.code).toBe('SESSION_EXPIRED');
    }
    expect(tokens.current()).toBeNull();
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
  });

  it('treats 401 REFRESH_RACE as a retry, not as a logout', async () => {
    let calls = 0;
    const { client, tokens, onSessionExpired } = setup({ accessToken: 'OLD', refreshToken: 'R1' }, (url, init) => {
      if (url.endsWith('/refresh')) {
        calls++;
        return calls === 1
          ? { status: 401, body: { success: false, code: 'REFRESH_RACE' } }
          : { status: 200, body: { success: true, data: { token: 'NEW', refreshToken: 'R2' } } };
      }
      return header(init, 'Authorization') === 'Bearer NEW' ? { status: 200, body: { success: true, data: 'ok' } } : { status: 401 };
    });
    await expect(client.get('/api/x')).resolves.toMatchObject({ data: 'ok' });
    expect(calls).toBe(2);
    expect(tokens.current()).toEqual({ accessToken: 'NEW', refreshToken: 'R2' });
    expect(onSessionExpired).not.toHaveBeenCalled();
  });

  it('expires the session when there is no refresh token (API without mobile refresh)', async () => {
    const { client, calls, onSessionExpired } = setup({ accessToken: 'A', refreshToken: null }, () => ({ status: 401 }));
    await expect(client.get('/api/x')).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
    expect(refreshCalls(calls)).toHaveLength(0);
    expect(onSessionExpired).toHaveBeenCalled();
  });

  it('keeps the session when the refresh fails because of the network', async () => {
    const { client, tokens, onSessionExpired } = setup({ accessToken: 'A', refreshToken: 'R' }, (url) => {
      if (url.endsWith('/refresh')) throw new TypeError('Network request failed');
      return { status: 401 };
    });
    await expect(client.get('/api/x')).rejects.toMatchObject({ code: 'NETWORK' });
    expect(tokens.current()).toEqual({ accessToken: 'A', refreshToken: 'R' });
    expect(onSessionExpired).not.toHaveBeenCalled();
  });

  it('does not refresh on login / public calls', async () => {
    const { client, calls } = setup(null, () => ({ status: 401, body: { success: false, message: 'Invalid credentials' } }));
    await expect(client.post('/api/auth/unified-login', { email: 'a', password: 'b' }, { auth: false })).rejects.toMatchObject({ status: 401, code: 'UNAUTHORIZED' });
    expect(refreshCalls(calls)).toHaveLength(0);
    expect(header(calls[0].init, 'Authorization')).toBeUndefined();
  });

  it('maps server codes and well-known messages to error codes', async () => {
    const { client, onPasswordChangeRequired } = setup({ accessToken: 'A', refreshToken: 'R' }, (url) => {
      if (url.endsWith('/graded')) return { status: 409, body: { success: false, code: 'ALREADY_GRADED', message: 'graded' } };
      if (url.endsWith('/locked')) return { status: 423, body: { success: false, message: 'ACCOUNT_LOCKED:12' } };
      if (url.endsWith('/lesson')) return { status: 403, body: { success: false, locked: true, message: 'Locked' } };
      if (url.endsWith('/pw')) return { status: 403, body: { success: false, code: 'PASSWORD_CHANGE_REQUIRED' } };
      return { status: 503 };
    });
    await expect(client.get('/api/graded')).rejects.toMatchObject({ code: 'ALREADY_GRADED', status: 409 });
    await expect(client.get('/api/locked')).rejects.toMatchObject({ code: 'ACCOUNT_LOCKED', meta: { minutes: 12 } });
    await expect(client.get('/api/lesson')).rejects.toMatchObject({ code: 'LOCKED_CONTENT' });
    await expect(client.get('/api/pw')).rejects.toMatchObject({ code: 'PASSWORD_CHANGE_REQUIRED' });
    await expect(client.get('/api/down')).rejects.toMatchObject({ code: 'SERVER' });
    expect(onPasswordChangeRequired).toHaveBeenCalledTimes(1);
  });

  it('reports network failures as NETWORK errors', async () => {
    const { client } = setup({ accessToken: 'A', refreshToken: 'R' }, () => { throw new TypeError('Network request failed'); });
    const e = await client.get('/api/x').catch((x) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(e.isNetwork).toBe(true);
  });

  it('tracks the server clock skew from the Date header', async () => {
    const { client } = setup({ accessToken: 'A', refreshToken: 'R' }, () => ({ status: 200, body: { success: true, data: null } }));
    await client.get('/api/x');
    expect(client.clockSkewMs).toBeGreaterThan(3000);
    expect(client.clockSkewMs).toBeLessThan(7000);
  });

  it('requestRaw: refreshes on 401, returns the raw response, throws ApiError on 403', async () => {
    const { client, calls } = setup({ accessToken: 'OLD', refreshToken: 'R1' }, (url, init) => {
      if (url.endsWith('/api/auth/refresh')) return { status: 200, body: { success: true, data: { token: 'NEW', refreshToken: 'R2' } } };
      if (url.endsWith('/denied')) return { status: 403, body: { success: false, message: 'AI tutor not enabled for this course' } };
      return header(init, 'Authorization') === 'Bearer NEW' ? { status: 200, body: { token: 'hi' } } : { status: 401 };
    });
    const res = await client.requestRaw('/api/ai-tutor/chat/c1', { method: 'POST', body: { message: 'x' } });
    expect(await res.text()).toBe('{"token":"hi"}');
    expect(refreshCalls(calls)).toHaveLength(1);
    expect(calls[calls.length - 1].init.credentials).toBe('omit');
    await expect(client.requestRaw('/denied', { method: 'POST', body: {} })).rejects.toMatchObject({ status: 403 });
  });
});
