import crypto from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, buildTestApp, resetDb, createStudent, createTeacher, SCHOOL_IP, MOBILE, PASSWORD } from './helpers';

// M1-01: token mode of the mobile client (X-Client: mobile) — tokens in the body, never cookies.

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); });

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

async function mobileLogin(email: string, password = PASSWORD) {
  return app.inject({ method: 'POST', url: '/api/auth/unified-login', headers: MOBILE, payload: { email, password }, remoteAddress: SCHOOL_IP });
}
const refresh = (refreshToken?: unknown) =>
  app.inject({ method: 'POST', url: '/api/auth/refresh', headers: MOBILE, payload: refreshToken === undefined ? {} : { refreshToken } });

describe('POST /api/auth/unified-login (mobile)', () => {
  it('returns token + refreshToken + expiresIn in the body and sets no cookies', async () => {
    const st = await createStudent(app.prisma);
    const res = await mobileLogin(st.email);
    expect(res.statusCode).toBe(200);
    expect(res.cookies).toHaveLength(0);
    expect(res.headers['set-cookie']).toBeUndefined();
    const d = res.json().data;
    expect(d).toMatchObject({ type: 'student', mustChangePassword: false, expiresIn: 900, user: { id: st.id, email: st.email } });
    expect(typeof d.token).toBe('string');
    expect(d.refreshToken).toMatch(/^[0-9a-f]{80}$/);
    const row = await app.prisma.refreshToken.findUnique({ where: { token: sha256(d.refreshToken) } });
    expect(row).toMatchObject({ userId: st.id, userType: 'student', revokedAt: null });

    // the access token works as a Bearer token
    const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { ...MOBILE, authorization: `Bearer ${d.token}` } });
    expect(me.statusCode).toBe(200);
    expect(me.json().data).toMatchObject({ id: st.id, type: 'student' });
  });

  it.each(['admin', 'teacher', 'parent'] as const)('%s with X-Client: mobile → 403 MOBILE_STUDENTS_ONLY, no tokens issued', async (kind) => {
    const bcrypt = (await import('bcrypt')).default;
    const password = await bcrypt.hash(PASSWORD, 4);
    const email = `${kind}-${Date.now()}@test.local`;
    const u = kind === 'admin'
      ? await app.prisma.user.create({ data: { email, password, name: 'A' } })
      : kind === 'teacher'
        ? await createTeacher(app.prisma).then((t) => app.prisma.teacher.update({ where: { id: t.id }, data: { email } }))
        : await app.prisma.parent.create({ data: { email, password, nameAz: 'P', nameRu: 'P', nameEn: 'P' } });
    const res = await mobileLogin(email);
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('MOBILE_STUDENTS_ONLY');
    expect(res.json().data).toBeUndefined();
    expect(res.cookies).toHaveLength(0);
    expect(await app.prisma.refreshToken.count({ where: { userId: u.id } })).toBe(0);

    // the same account still logs in on the site
    const web = await app.inject({ method: 'POST', url: '/api/auth/unified-login', payload: { email, password: PASSWORD }, remoteAddress: SCHOOL_IP });
    expect(web.statusCode).toBe(200);
    expect(web.json().data.type).toBe(kind);
  });

  it('a wrong password of a teacher in the app is still 401 (no account probing)', async () => {
    const t = await createTeacher(app.prisma);
    expect((await mobileLogin(t.email!, 'Wrong12345')).statusCode).toBe(401);
  });

  it('401 on wrong credentials, 423 ACCOUNT_LOCKED when locked', async () => {
    const st = await createStudent(app.prisma);
    expect((await mobileLogin(st.email, 'Wrong12345')).statusCode).toBe(401);
    await app.prisma.student.update({ where: { id: st.id }, data: { lockedUntil: new Date(Date.now() + 10 * 60_000) } });
    const locked = await mobileLogin(st.email);
    expect(locked.statusCode).toBe(423);
    expect(locked.json().message).toMatch(/^ACCOUNT_LOCKED:\d+$/);
  });

  it('a mobile request with no cookies needs no CSRF token for writes', async () => {
    const st = await createStudent(app.prisma);
    const { token } = (await mobileLogin(st.email)).json().data;
    const res = await app.inject({
      method: 'POST', url: '/api/auth/change-password', headers: { ...MOBILE, authorization: `Bearer ${token}` },
      payload: { currentPassword: PASSWORD, newPassword: 'NewSecret456' },
    });
    expect(res.statusCode).toBe(200);
  });
});

describe('POST /api/auth/refresh (mobile)', () => {
  it('rotates: new pair in the body, old token revoked, same family, no cookies', async () => {
    const st = await createStudent(app.prisma);
    const first = (await mobileLogin(st.email)).json().data;
    const res = await refresh(first.refreshToken);
    expect(res.statusCode).toBe(200);
    expect(res.cookies).toHaveLength(0);
    const d = res.json().data;
    expect(d.expiresIn).toBe(900);
    expect(d.refreshToken).not.toBe(first.refreshToken);
    expect(typeof d.token).toBe('string');
    const [oldRow, newRow] = await Promise.all([
      app.prisma.refreshToken.findUnique({ where: { token: sha256(first.refreshToken) } }),
      app.prisma.refreshToken.findUnique({ where: { token: sha256(d.refreshToken) } }),
    ]);
    expect(oldRow?.revokedAt).not.toBeNull();
    expect(newRow?.revokedAt).toBeNull();
    expect(newRow?.family).toBe(oldRow?.family);
  });

  it('reusing a rotated token → 401 and the whole family is revoked', async () => {
    const st = await createStudent(app.prisma);
    const first = (await mobileLogin(st.email)).json().data;
    const second = (await refresh(first.refreshToken)).json().data;
    // a replay later than the 30 s race window (Review-3)
    await app.prisma.refreshToken.updateMany({ where: { token: sha256(first.refreshToken) }, data: { revokedAt: new Date(Date.now() - 60_000) } });
    const replay = await refresh(first.refreshToken);
    expect(replay.statusCode).toBe(401);
    expect((await refresh(second.refreshToken)).statusCode).toBe(401);
    const family = (await app.prisma.refreshToken.findUnique({ where: { token: sha256(first.refreshToken) } }))!.family;
    expect(await app.prisma.refreshToken.count({ where: { family, revokedAt: null } })).toBe(0);
  });

  it('expired refresh token → 401', async () => {
    const st = await createStudent(app.prisma);
    const first = (await mobileLogin(st.email)).json().data;
    await app.prisma.refreshToken.updateMany({ where: { userId: st.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await refresh(first.refreshToken);
    expect(res.statusCode).toBe(401);
    expect(res.json().message).toMatch(/expired/i);
  });

  it('401 without / with an invalid refreshToken in the body', async () => {
    expect((await refresh()).statusCode).toBe(401);
    expect((await refresh(12345)).statusCode).toBe(401);
    expect((await refresh('nope')).statusCode).toBe(401);
  });

  it('the mobile flow ignores a refresh cookie', async () => {
    const st = await createStudent(app.prisma);
    const first = (await mobileLogin(st.email)).json().data;
    const res = await app.inject({ method: 'POST', url: '/api/auth/refresh', headers: MOBILE, cookies: { futureup_refresh: first.refreshToken }, payload: {} });
    expect(res.statusCode).toBe(401);
  });
});

describe('POST /api/auth/logout (mobile)', () => {
  it('revokes the refresh token from the body; it cannot be used afterwards', async () => {
    const st = await createStudent(app.prisma);
    const d = (await mobileLogin(st.email)).json().data;
    const res = await app.inject({
      method: 'POST', url: '/api/auth/logout', headers: { ...MOBILE, authorization: `Bearer ${d.token}` }, payload: { refreshToken: d.refreshToken },
    });
    expect(res.statusCode).toBe(200);
    const row = await app.prisma.refreshToken.findUnique({ where: { token: sha256(d.refreshToken) } });
    expect(row?.revokedAt).not.toBeNull();
    expect((await refresh(d.refreshToken)).statusCode).toBe(401);
  });

  it('200 even without a body (nothing to revoke)', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: MOBILE, payload: {} });
    expect(res.statusCode).toBe(200);
  });
});
