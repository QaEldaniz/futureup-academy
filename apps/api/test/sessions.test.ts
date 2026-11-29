import crypto from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  App, buildTestApp, resetDb, createStudent, createAdmin, webLogin, cookiesOf, randomIp, bearer, MOBILE, PASSWORD,
} from './helpers';

// M1-02: change / reset password and deactivation end the other sessions (refresh-token families).

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); });

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const NEW = 'NewSecret456';

async function mobileLogin(email: string, password = PASSWORD) {
  const res = await app.inject({ method: 'POST', url: '/api/auth/unified-login', headers: MOBILE, payload: { email, password }, remoteAddress: randomIp() });
  return res.json().data as { token: string; refreshToken: string };
}
const mobileRefresh = (refreshToken: string) =>
  app.inject({ method: 'POST', url: '/api/auth/refresh', headers: MOBILE, payload: { refreshToken } });
const webRefresh = (cookie: string) =>
  app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { futureup_refresh: cookie } });
const activeTokens = (userId: string) => app.prisma.refreshToken.count({ where: { userId, revokedAt: null } });

describe('change-password ends the other sessions', () => {
  it('mobile: the phone that changed the password stays logged in, the web session ends', async () => {
    const st = await createStudent(app.prisma);
    const web = (await webLogin(app, st.email)).cookies;
    const phone = await mobileLogin(st.email);
    const otherPhone = await mobileLogin(st.email);

    const res = await app.inject({
      method: 'POST', url: '/api/auth/change-password', headers: { ...MOBILE, authorization: `Bearer ${phone.token}` },
      payload: { currentPassword: PASSWORD, newPassword: NEW, refreshToken: phone.refreshToken },
    });
    expect(res.statusCode).toBe(200);

    expect((await webRefresh(web.futureup_refresh)).statusCode).toBe(401);
    expect((await mobileRefresh(otherPhone.refreshToken)).statusCode).toBe(401);
    const kept = await mobileRefresh(phone.refreshToken);
    expect(kept.statusCode).toBe(200);
    expect(await activeTokens(st.id)).toBe(1);
  });

  it('web: the browser that changed the password keeps its session (refresh cookie), the app is logged out', async () => {
    const st = await createStudent(app.prisma);
    const web = (await webLogin(app, st.email)).cookies;
    const phone = await mobileLogin(st.email);
    const res = await app.inject({
      method: 'POST', url: '/api/auth/change-password',
      cookies: { futureup_token: web.futureup_token, futureup_csrf: web.futureup_csrf, futureup_refresh: web.futureup_refresh },
      headers: { 'x-csrf-token': web.futureup_csrf },
      payload: { currentPassword: PASSWORD, newPassword: NEW },
    });
    expect(res.statusCode).toBe(200);
    expect((await mobileRefresh(phone.refreshToken)).statusCode).toBe(401);
    const kept = await webRefresh(web.futureup_refresh);
    expect(kept.statusCode).toBe(200);
    expect(cookiesOf(kept).futureup_refresh).toBeTruthy();
  });

  it('without a refresh token of the caller every session is revoked', async () => {
    const st = await createStudent(app.prisma);
    await mobileLogin(st.email);
    await webLogin(app, st.email);
    const res = await app.inject({
      method: 'POST', url: '/api/auth/change-password', headers: bearer(app, st.id, 'student'),
      payload: { currentPassword: PASSWORD, newPassword: NEW },
    });
    expect(res.statusCode).toBe(200);
    expect(await activeTokens(st.id)).toBe(0);
  });

  it("a refresh token of another user does not protect anything", async () => {
    const st = await createStudent(app.prisma);
    const other = await createStudent(app.prisma);
    await mobileLogin(st.email);
    const foreign = await mobileLogin(other.email);
    await app.inject({
      method: 'POST', url: '/api/auth/change-password', headers: { ...MOBILE, ...bearer(app, st.id, 'student') },
      payload: { currentPassword: PASSWORD, newPassword: NEW, refreshToken: foreign.refreshToken },
    });
    expect(await activeTokens(st.id)).toBe(0);
    expect(await activeTokens(other.id)).toBe(1);
  });

  it('a failed change (wrong current password) revokes nothing', async () => {
    const st = await createStudent(app.prisma);
    await mobileLogin(st.email);
    const res = await app.inject({
      method: 'POST', url: '/api/auth/change-password', headers: bearer(app, st.id, 'student'),
      payload: { currentPassword: 'Wrong12345', newPassword: NEW },
    });
    expect(res.statusCode).toBe(400);
    expect(await activeTokens(st.id)).toBe(1);
  });
});

describe('reset-password ends every session', () => {
  it('forgot → reset with the e-mailed code: all refresh tokens revoked', async () => {
    const st = await createStudent(app.prisma);
    const phone = await mobileLogin(st.email);
    await webLogin(app, st.email);
    const forgot = await app.inject({ method: 'POST', url: '/api/auth/forgot-password', payload: { email: st.email }, remoteAddress: randomIp() });
    expect(forgot.statusCode).toBe(200);
    const vt = await app.prisma.verificationToken.findFirst({ where: { email: st.email, type: 'PASSWORD_RESET', used: false } });
    expect(vt).not.toBeNull();

    const reset = await app.inject({
      method: 'POST', url: '/api/auth/reset-password', payload: { email: st.email, code: vt!.code, newPassword: NEW }, remoteAddress: randomIp(),
    });
    expect(reset.statusCode).toBe(200);
    expect(await activeTokens(st.id)).toBe(0);
    expect((await mobileRefresh(phone.refreshToken)).statusCode).toBe(401);
    expect(await mobileLogin(st.email, NEW)).toHaveProperty('refreshToken');
  });

  it('400 for a wrong code (sessions untouched)', async () => {
    const st = await createStudent(app.prisma);
    await mobileLogin(st.email);
    const res = await app.inject({
      method: 'POST', url: '/api/auth/reset-password', payload: { email: st.email, code: '000000', newPassword: NEW }, remoteAddress: randomIp(),
    });
    expect(res.statusCode).toBe(400);
    expect(await activeTokens(st.id)).toBe(1);
  });
});

describe('deactivation by the admin', () => {
  it('PUT /api/admin/students/:id { isActive: false } revokes every session; refresh → 401', async () => {
    const admin = await createAdmin(app.prisma);
    const st = await createStudent(app.prisma);
    const phone = await mobileLogin(st.email);
    const res = await app.inject({
      method: 'PUT', url: `/api/admin/students/${st.id}`, headers: bearer(app, admin.id, 'admin', 'ADMIN'), payload: { isActive: false },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.isActive).toBe(false);
    expect(await activeTokens(st.id)).toBe(0);
    const r = await mobileRefresh(phone.refreshToken);
    expect(r.statusCode).toBe(401);
  });

  it('a password set by the admin revokes every session', async () => {
    const admin = await createAdmin(app.prisma);
    const st = await createStudent(app.prisma);
    await mobileLogin(st.email);
    const res = await app.inject({
      method: 'PUT', url: `/api/admin/students/${st.id}`, headers: bearer(app, admin.id, 'admin', 'ADMIN'), payload: { password: 'Temp12345' },
    });
    expect(res.statusCode).toBe(200);
    expect(await activeTokens(st.id)).toBe(0);
  });

  it('other edits keep the sessions', async () => {
    const admin = await createAdmin(app.prisma);
    const st = await createStudent(app.prisma);
    await mobileLogin(st.email);
    await app.inject({ method: 'PUT', url: `/api/admin/students/${st.id}`, headers: bearer(app, admin.id, 'admin', 'ADMIN'), payload: { name: 'Renamed' } });
    expect(await activeTokens(st.id)).toBe(1);
  });

  it('refresh of an inactive student → 401 User deactivated (even with a still-valid token)', async () => {
    const st = await createStudent(app.prisma);
    const phone = await mobileLogin(st.email);
    await app.prisma.student.update({ where: { id: st.id }, data: { isActive: false } });
    const r = await mobileRefresh(phone.refreshToken);
    expect(r.statusCode).toBe(401);
    expect(r.json().message).toBe('User deactivated');
    const row = await app.prisma.refreshToken.findUnique({ where: { token: sha256(phone.refreshToken) } });
    expect(row?.revokedAt).not.toBeNull();
  });
});
