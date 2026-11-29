import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, buildTestApp, resetDb, createStudent, createAdmin, bearer, randomIp, webLogin, MOBILE, PASSWORD } from './helpers';
import { installFakePush, flushPushes } from './push-fake';

// M1-03: POST /api/student/account/delete-request

let app: App;
beforeAll(async () => { app = await buildTestApp(); installFakePush(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); });

const URL = '/api/student/account/delete-request';

async function mobileLogin(email: string) {
  const res = await app.inject({ method: 'POST', url: '/api/auth/unified-login', headers: MOBILE, payload: { email, password: PASSWORD }, remoteAddress: randomIp() });
  return res.json().data as { token: string; refreshToken: string };
}

describe('POST /api/student/account/delete-request', () => {
  it('202: deactivates, revokes sessions, removes devices, notifies admins, audits', async () => {
    const admin = await createAdmin(app.prisma);
    const editor = await createAdmin(app.prisma, { role: 'EDITOR' });
    const st = await createStudent(app.prisma);
    const s = await mobileLogin(st.email);
    await app.prisma.deviceToken.create({ data: { userId: st.id, userType: 'student', token: 'ExponentPushToken[x]', platform: 'ios' } });

    const res = await app.inject({
      method: 'POST', url: URL, headers: { ...MOBILE, authorization: `Bearer ${s.token}` }, payload: { reason: 'Kursu bitirdim' },
    });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ success: true, message: 'ACCOUNT_DELETE_REQUESTED' });
    await flushPushes();

    // state
    const after = await app.prisma.student.findUnique({ where: { id: st.id } });
    expect(after?.isActive).toBe(false);
    expect(await app.prisma.refreshToken.count({ where: { userId: st.id, revokedAt: null } })).toBe(0);
    expect(await app.prisma.deviceToken.count({ where: { userId: st.id } })).toBe(0);
    const refresh = await app.inject({ method: 'POST', url: '/api/auth/refresh', headers: MOBILE, payload: { refreshToken: s.refreshToken } });
    expect(refresh.statusCode).toBe(401);
    const relogin = await app.inject({ method: 'POST', url: '/api/auth/unified-login', headers: MOBILE, payload: { email: st.email, password: PASSWORD }, remoteAddress: randomIp() });
    expect(relogin.statusCode).toBe(403);
    expect(relogin.json().message).toBe('ACCOUNT_PENDING_APPROVAL');

    // admin sees the request (ADMIN / SUPER_ADMIN only)
    const bell = await app.inject({ method: 'GET', url: '/api/notifications', headers: bearer(app, admin.id, 'admin', 'ADMIN') });
    expect(bell.json().data).toHaveLength(1);
    expect(bell.json().data[0]).toMatchObject({ type: 'SYSTEM', title: 'Account deletion request', link: `/admin/students/${st.id}/edit` });
    expect(bell.json().data[0].message).toContain(st.email);
    expect(bell.json().data[0].message).toContain('Kursu bitirdim');
    expect(await app.prisma.notification.count({ where: { userId: editor.id } })).toBe(0);
    const adminView = await app.inject({ method: 'GET', url: `/api/admin/students/${st.id}`, headers: bearer(app, admin.id, 'admin', 'ADMIN') });
    expect(adminView.json().data.isActive).toBe(false);

    const audit = await app.prisma.auditLog.findFirst({ where: { event: 'ACCOUNT_DELETE_REQUESTED', userId: st.id } });
    expect(audit?.metadata).toMatchObject({ reason: 'Kursu bitirdim' });
  });

  it('202 without a reason; a repeated request does not notify the admins again', async () => {
    const admin = await createAdmin(app.prisma);
    const st = await createStudent(app.prisma);
    const h = bearer(app, st.id, 'student');
    expect((await app.inject({ method: 'POST', url: URL, headers: h, payload: {} })).statusCode).toBe(202);
    expect((await app.inject({ method: 'POST', url: URL, headers: h })).statusCode).toBe(202);
    expect(await app.prisma.notification.count({ where: { userId: admin.id } })).toBe(1);
  });

  it('works for a student with a temporary password', async () => {
    const st = await createStudent(app.prisma, { mustChangePassword: true });
    const res = await app.inject({ method: 'POST', url: URL, headers: bearer(app, st.id, 'student'), payload: {} });
    expect(res.statusCode).toBe(202);
  });

  it('web (cookie) client: CSRF required, cookies cleared', async () => {
    const st = await createStudent(app.prisma);
    const { cookies } = await webLogin(app, st.email);
    const noCsrf = await app.inject({ method: 'POST', url: URL, cookies: { futureup_token: cookies.futureup_token }, payload: {} });
    expect(noCsrf.statusCode).toBe(403);
    const res = await app.inject({
      method: 'POST', url: URL, cookies: { futureup_token: cookies.futureup_token, futureup_csrf: cookies.futureup_csrf },
      headers: { 'x-csrf-token': cookies.futureup_csrf }, payload: {},
    });
    expect(res.statusCode).toBe(202);
    expect(res.cookies.find((c) => c.name === 'futureup_token')?.value).toBe('');
  });

  it.each([[{ reason: 42 }], [{ reason: 'x'.repeat(1001) }]])('400 INVALID_REASON for %j', async (payload) => {
    const st = await createStudent(app.prisma);
    const res = await app.inject({ method: 'POST', url: URL, headers: bearer(app, st.id, 'student'), payload });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('INVALID_REASON');
    expect((await app.prisma.student.findUnique({ where: { id: st.id } }))?.isActive).toBe(true);
  });

  it('401 without a token, 403 for non-students', async () => {
    expect((await app.inject({ method: 'POST', url: URL, payload: {} })).statusCode).toBe(401);
    const admin = await createAdmin(app.prisma);
    expect((await app.inject({ method: 'POST', url: URL, headers: bearer(app, admin.id, 'admin', 'ADMIN'), payload: {} })).statusCode).toBe(403);
  });
});
