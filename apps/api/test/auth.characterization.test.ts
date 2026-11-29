import crypto from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  App, buildTestApp, resetDb, createStudent, webLogin, cookiesOf, SCHOOL_IP, bearer, PASSWORD,
} from './helpers';

// Characterization tests: pin the current web (cookie) behaviour of login, refresh and change-password
// before the mobile changes. These must keep passing unchanged.

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); });

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

describe('POST /api/auth/unified-login (student, web)', () => {
  it('logs in, sets the auth/refresh/csrf cookies and returns the student', async () => {
    const st = await createStudent(app.prisma);
    const { res, cookies } = await webLogin(app, st.email);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.success).toBe(true);
    expect(body.data.type).toBe('student');
    expect(body.data.redirect).toBe('/lms/student');
    expect(body.data.mustChangePassword).toBe(false);
    expect(body.data.user).toEqual({ id: st.id, email: st.email, name: st.name, photo: null, mustChangePassword: false });
    expect(typeof body.data.token).toBe('string');
    expect(body.data.refreshToken).toBeUndefined();
    expect(cookies.futureup_token).toBe(body.data.token);
    expect(cookies.futureup_refresh).toMatch(/^[0-9a-f]{80}$/);
    expect(cookies.futureup_csrf).toMatch(/^[0-9a-f]{64}$/);

    const stored = await app.prisma.refreshToken.findUnique({ where: { token: sha256(cookies.futureup_refresh) } });
    expect(stored).toMatchObject({ userId: st.id, userType: 'student', revokedAt: null });
    const after = await app.prisma.student.findUnique({ where: { id: st.id } });
    expect(after?.lastLoginAt).not.toBeNull();
    const audit = await app.prisma.auditLog.findFirst({ where: { event: 'LOGIN_SUCCESS', userId: st.id } });
    expect(audit).not.toBeNull();
  });

  it('is case-insensitive on e-mail', async () => {
    const st = await createStudent(app.prisma);
    const { res } = await webLogin(app, `  ${st.email.toUpperCase()} `);
    expect(res.statusCode).toBe(200);
  });

  it('400 when e-mail or password is missing', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/unified-login', payload: { email: 'a@b.c' }, remoteAddress: SCHOOL_IP });
    expect(res.statusCode).toBe(400);
  });

  it('401 on a wrong password and counts the failed attempt', async () => {
    const st = await createStudent(app.prisma);
    const { res } = await webLogin(app, st.email, 'Wrong12345');
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ success: false, message: 'Invalid credentials' });
    expect((await app.prisma.student.findUnique({ where: { id: st.id } }))?.failedLoginAttempts).toBe(1);
  });

  it('401 for an unknown e-mail', async () => {
    const { res } = await webLogin(app, 'nobody@test.local');
    expect(res.statusCode).toBe(401);
  });

  it('423 ACCOUNT_LOCKED:<min> after 5 wrong passwords, even with the right one', async () => {
    const st = await createStudent(app.prisma);
    for (let i = 0; i < 5; i++) await webLogin(app, st.email, 'Wrong12345');
    const { res } = await webLogin(app, st.email);
    expect(res.statusCode).toBe(423);
    expect(res.json().message).toMatch(/^ACCOUNT_LOCKED:\d+$/);
  });

  it('403 ACCOUNT_PENDING_APPROVAL for an inactive student with the right password', async () => {
    const st = await createStudent(app.prisma, { isActive: false });
    const { res } = await webLogin(app, st.email);
    expect(res.statusCode).toBe(403);
    expect(res.json().message).toBe('ACCOUNT_PENDING_APPROVAL');
  });

  it('temporary password: redirect to the change-password page', async () => {
    const st = await createStudent(app.prisma, { mustChangePassword: true });
    const { res } = await webLogin(app, st.email);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ mustChangePassword: true, redirect: '/lms/change-password' });
  });
});

describe('POST /api/auth/refresh (web, cookie)', () => {
  it('rotates the refresh token within the same family', async () => {
    const st = await createStudent(app.prisma);
    const { cookies } = await webLogin(app, st.email);
    const res = await app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { futureup_refresh: cookies.futureup_refresh } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ success: true });
    const next = cookiesOf(res);
    expect(next.futureup_refresh).toBeTruthy();
    expect(next.futureup_refresh).not.toBe(cookies.futureup_refresh);
    expect(next.futureup_token).toBeTruthy();

    const old = await app.prisma.refreshToken.findUnique({ where: { token: sha256(cookies.futureup_refresh) } });
    const fresh = await app.prisma.refreshToken.findUnique({ where: { token: sha256(next.futureup_refresh) } });
    expect(old?.revokedAt).not.toBeNull();
    expect(fresh?.revokedAt).toBeNull();
    expect(fresh?.family).toBe(old?.family);
  });

  it('reuse of a rotated token → 401 and the whole family is revoked', async () => {
    const st = await createStudent(app.prisma);
    const { cookies } = await webLogin(app, st.email);
    const first = await app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { futureup_refresh: cookies.futureup_refresh } });
    const rotated = cookiesOf(first).futureup_refresh;

    // a replay later than the 30 s race window (Review-3)
    await app.prisma.refreshToken.updateMany({ where: { token: sha256(cookies.futureup_refresh) }, data: { revokedAt: new Date(Date.now() - 60_000) } });
    const replay = await app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { futureup_refresh: cookies.futureup_refresh } });
    expect(replay.statusCode).toBe(401);
    expect(replay.json().message).toMatch(/reuse/i);

    const stillValid = await app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { futureup_refresh: rotated } });
    expect(stillValid.statusCode).toBe(401);
    const family = (await app.prisma.refreshToken.findUnique({ where: { token: sha256(rotated) } }))!.family;
    expect(await app.prisma.refreshToken.count({ where: { family, revokedAt: null } })).toBe(0);
    // both the replay and the use of the (now revoked) rotated token are logged as reuse
    expect(await app.prisma.auditLog.count({ where: { event: 'TOKEN_REUSE_DETECTED', userId: st.id } })).toBe(2);
  });

  it('401 without a refresh cookie', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/refresh' });
    expect(res.statusCode).toBe(401);
  });

  it('401 for an unknown refresh token', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { futureup_refresh: 'f'.repeat(80) } });
    expect(res.statusCode).toBe(401);
  });

  it('401 for an expired refresh token', async () => {
    const st = await createStudent(app.prisma);
    const { cookies } = await webLogin(app, st.email);
    await app.prisma.refreshToken.updateMany({ where: { userId: st.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { futureup_refresh: cookies.futureup_refresh } });
    expect(res.statusCode).toBe(401);
    expect(res.json().message).toMatch(/expired/i);
  });
});

describe('POST /api/auth/change-password', () => {
  const NEW = 'NewSecret456';

  it('cookie client without the CSRF header → 403', async () => {
    const st = await createStudent(app.prisma);
    const { cookies } = await webLogin(app, st.email);
    const res = await app.inject({
      method: 'POST', url: '/api/auth/change-password',
      cookies: { futureup_token: cookies.futureup_token, futureup_csrf: cookies.futureup_csrf },
      payload: { currentPassword: PASSWORD, newPassword: NEW },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().message).toBe('CSRF validation failed');
  });

  it('cookie client with CSRF: changes the password, clears mustChangePassword', async () => {
    const st = await createStudent(app.prisma, { mustChangePassword: true });
    const { cookies } = await webLogin(app, st.email);
    const res = await app.inject({
      method: 'POST', url: '/api/auth/change-password',
      cookies: { futureup_token: cookies.futureup_token, futureup_csrf: cookies.futureup_csrf },
      headers: { 'x-csrf-token': cookies.futureup_csrf },
      payload: { currentPassword: PASSWORD, newPassword: NEW },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({ redirect: '/lms/student', mustChangePassword: false });
    expect((await app.prisma.student.findUnique({ where: { id: st.id } }))?.mustChangePassword).toBe(false);
    expect((await webLogin(app, st.email, NEW)).res.statusCode).toBe(200);
    expect((await webLogin(app, st.email, PASSWORD)).res.statusCode).toBe(401);
  });

  it('Bearer client (no cookies) needs no CSRF', async () => {
    const st = await createStudent(app.prisma);
    const res = await app.inject({
      method: 'POST', url: '/api/auth/change-password', headers: bearer(app, st.id, 'student'),
      payload: { currentPassword: PASSWORD, newPassword: NEW },
    });
    expect(res.statusCode).toBe(200);
  });

  it.each([
    [{ currentPassword: PASSWORD }, 'PASSWORD_REQUIRED'],
    [{ currentPassword: 'Wrong12345', newPassword: NEW }, 'INVALID_CURRENT_PASSWORD'],
    [{ currentPassword: PASSWORD, newPassword: 'short1' }, 'PASSWORD_TOO_SHORT'],
    [{ currentPassword: PASSWORD, newPassword: 'onlyletters' }, 'PASSWORD_NEEDS_DIGIT'],
    [{ currentPassword: PASSWORD, newPassword: '1234567890' }, 'PASSWORD_NEEDS_LETTER'],
    [{ currentPassword: PASSWORD, newPassword: PASSWORD }, 'PASSWORD_SAME_AS_CURRENT'],
  ])('400 %j → %s', async (payload, code) => {
    const st = await createStudent(app.prisma);
    const res = await app.inject({ method: 'POST', url: '/api/auth/change-password', headers: bearer(app, st.id, 'student'), payload });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe(code);
  });

  it('401 without authentication', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/change-password', payload: { currentPassword: PASSWORD, newPassword: NEW } });
    expect(res.statusCode).toBe(401);
  });

  it('temporary password blocks other endpoints with 403 PASSWORD_CHANGE_REQUIRED', async () => {
    const st = await createStudent(app.prisma, { mustChangePassword: true });
    const res = await app.inject({ method: 'GET', url: '/api/student/courses', headers: bearer(app, st.id, 'student') });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('PASSWORD_CHANGE_REQUIRED');
  });
});
