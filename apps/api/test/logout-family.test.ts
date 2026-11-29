import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, buildTestApp, resetDb, createStudent, SCHOOL_IP, MOBILE, PASSWORD } from './helpers';
import { loginAttempts } from '../src/routes/auth.routes.js';

// Review-8: logout ends the whole session (refresh-token family) of the presented token.

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); loginAttempts.reset(); });

const login = async (email: string) => (await app.inject({
  method: 'POST', url: '/api/auth/unified-login', headers: MOBILE, payload: { email, password: PASSWORD }, remoteAddress: SCHOOL_IP,
})).json().data as { token: string; refreshToken: string };
const refresh = (refreshToken: string) => app.inject({ method: 'POST', url: '/api/auth/refresh', headers: MOBILE, payload: { refreshToken } });
const logout = (refreshToken: string) => app.inject({ method: 'POST', url: '/api/auth/logout', headers: MOBILE, payload: { refreshToken } });
const live = (userId: string) => app.prisma.refreshToken.count({ where: { userId, revokedAt: null } });

describe('POST /api/auth/logout (family)', () => {
  it('logging out with an older token of the session also kills the rotated one', async () => {
    const st = await createStudent(app.prisma);
    const s = await login(st.email);
    const t2 = (await refresh(s.refreshToken)).json().data.refreshToken;
    expect((await logout(s.refreshToken)).statusCode).toBe(200);
    expect((await refresh(t2)).statusCode).toBe(401);
    expect(await live(st.id)).toBe(0);
  });

  it("removes the session's devices but keeps other sessions and their devices", async () => {
    const st = await createStudent(app.prisma);
    const a = await login(st.email);
    const b = await login(st.email);
    for (const [s, token] of [[a, 'ExponentPushToken[a]'], [b, 'ExponentPushToken[b]']] as const) {
      await app.inject({ method: 'POST', url: '/api/devices', headers: { ...MOBILE, authorization: `Bearer ${s.token}` }, payload: { token, platform: 'ios' } });
    }
    await logout(a.refreshToken);
    expect((await app.prisma.deviceToken.findMany()).map((d) => d.token)).toEqual(['ExponentPushToken[b]']);
    expect((await refresh(b.refreshToken)).statusCode).toBe(200);
  });

  it('an unknown token: 200, nothing revoked', async () => {
    const st = await createStudent(app.prisma);
    await login(st.email);
    expect((await logout('f'.repeat(80))).statusCode).toBe(200);
    expect(await live(st.id)).toBe(1);
  });
});
