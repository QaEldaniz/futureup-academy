import crypto from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, buildTestApp, resetDb, createStudent, SCHOOL_IP, MOBILE, PASSWORD } from './helpers';
import { loginAttempts } from '../src/routes/auth.routes.js';

// Review-3: atomic rotation + a 30 s race window for the immediately previous token.

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); loginAttempts.reset(); });

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const refresh = (refreshToken: string) =>
  app.inject({ method: 'POST', url: '/api/auth/refresh', headers: MOBILE, payload: { refreshToken } });
async function login() {
  const st = await createStudent(app.prisma);
  const d = (await app.inject({
    method: 'POST', url: '/api/auth/unified-login', headers: MOBILE, payload: { email: st.email, password: PASSWORD }, remoteAddress: SCHOOL_IP,
  })).json().data as { refreshToken: string };
  const family = (await app.prisma.refreshToken.findUnique({ where: { token: sha256(d.refreshToken) } }))!.family;
  return { st, rt: d.refreshToken, family };
}
const live = (family: string) => app.prisma.refreshToken.count({ where: { family, revokedAt: null } });
const age = (token: string, ms: number) =>
  app.prisma.refreshToken.updateMany({ where: { token: sha256(token) }, data: { revokedAt: new Date(Date.now() - ms) } });

describe('refresh rotation races', () => {
  it('two concurrent refreshes with one token: one wins, the other gets 401 REFRESH_RACE, session intact', async () => {
    const { rt, family } = await login();
    const [a, b] = await Promise.all([refresh(rt), refresh(rt)]);
    const codes = [a.statusCode, b.statusCode].sort();
    expect(codes).toEqual([200, 401]);
    const loser = a.statusCode === 401 ? a : b;
    const winner = a.statusCode === 200 ? a : b;
    expect(loser.json().code).toBe('REFRESH_RACE');
    expect(await live(family)).toBe(1);
    expect((await refresh(winner.json().data.refreshToken)).statusCode).toBe(200);
  });

  it('retry after a lost response → 401 REFRESH_RACE, the family is not revoked', async () => {
    const { rt, family } = await login();
    const lost = await refresh(rt);
    expect(lost.statusCode).toBe(200);
    const retry = await refresh(rt);
    expect(retry.statusCode).toBe(401);
    expect(retry.json().code).toBe('REFRESH_RACE');
    expect(await live(family)).toBe(1);
    expect((await refresh(lost.json().data.refreshToken)).statusCode).toBe(200);
  });

  it('after the 30 s window the same replay is reuse: 401 TOKEN_REUSE, family revoked', async () => {
    const { rt, family } = await login();
    const next = (await refresh(rt)).json().data.refreshToken;
    await age(rt, 31_000);
    const replay = await refresh(rt);
    expect(replay.statusCode).toBe(401);
    expect(replay.json().code).toBe('TOKEN_REUSE');
    expect(await live(family)).toBe(0);
    expect((await refresh(next)).statusCode).toBe(401);
  });

  it('an older token (two rotations back) is reuse even inside the window', async () => {
    const { rt, family } = await login();
    const t2 = (await refresh(rt)).json().data.refreshToken;
    await refresh(t2);
    const replay = await refresh(rt);
    expect(replay.json().code).toBe('TOKEN_REUSE');
    expect(await live(family)).toBe(0);
  });

  it('a token of a logged-out session is reuse (no live successor)', async () => {
    const { rt, family } = await login();
    await app.inject({ method: 'POST', url: '/api/auth/logout', headers: MOBILE, payload: { refreshToken: rt } });
    const res = await refresh(rt);
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('TOKEN_REUSE');
    expect(await live(family)).toBe(0);
  });
});
