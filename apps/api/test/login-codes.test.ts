import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, buildTestApp, resetDb, createStudent, createTeacher, createAdmin, randomIp, PASSWORD, MOBILE } from './helpers';

// QA: login errors carry a stable `code` next to the unchanged `message` the website relies on.

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); });

const login = (url: string, payload: Record<string, unknown>, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url, payload, headers, remoteAddress: randomIp() });
const unified = (email: string, password: string, headers: Record<string, string> = {}) =>
  login('/api/auth/unified-login', { email, password }, headers);

describe('unified-login error codes', () => {
  it('200 with the right password (no code)', async () => {
    const st = await createStudent(app.prisma);
    const res = await unified(st.email, PASSWORD);
    expect(res.statusCode).toBe(200);
    expect(res.json().code).toBeUndefined();
  });

  it('400 CREDENTIALS_REQUIRED', async () => {
    const res = await login('/api/auth/unified-login', { email: 'x@test.local' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'CREDENTIALS_REQUIRED', message: 'Email and password are required' });
  });

  it('401 INVALID_CREDENTIALS for a wrong password and for an unknown e-mail (same body)', async () => {
    const st = await createStudent(app.prisma);
    const wrong = await unified(st.email, 'Wrong1234');
    const unknown = await unified('nobody@test.local', 'Wrong1234');
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json()).toEqual({ success: false, code: 'INVALID_CREDENTIALS', message: 'Invalid credentials' });
    expect(unknown.json()).toEqual(wrong.json());
  });

  it('423 ACCOUNT_LOCKED with minutes after 5 wrong passwords (message unchanged), lockedUntil set', async () => {
    const st = await createStudent(app.prisma);
    for (let i = 0; i < 5; i++) await unified(st.email, 'Wrong1234');
    const res = await unified(st.email, PASSWORD);
    expect(res.statusCode).toBe(423);
    const body = res.json();
    expect(body.code).toBe('ACCOUNT_LOCKED');
    expect(body.minutes).toBeGreaterThan(0);
    expect(body.minutes).toBeLessThanOrEqual(15);
    expect(body.message).toBe(`ACCOUNT_LOCKED:${body.minutes}`);
    expect((await app.prisma.student.findUniqueOrThrow({ where: { id: st.id } })).lockedUntil).not.toBeNull();
  });

  it('403 ACCOUNT_INACTIVE for a deactivated student (message ACCOUNT_PENDING_APPROVAL kept), also on mobile', async () => {
    const st = await createStudent(app.prisma, { isActive: false });
    for (const headers of [{}, MOBILE]) {
      const res = await unified(st.email, PASSWORD, headers);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ code: 'ACCOUNT_INACTIVE', message: 'ACCOUNT_PENDING_APPROVAL' });
    }
  });
});

describe('legacy logins get the same codes', () => {
  it('/login (admin) and /teacher/login: INVALID_CREDENTIALS, ACCOUNT_LOCKED', async () => {
    const admin = await createAdmin(app.prisma);
    const teacher = await createTeacher(app.prisma);
    expect((await login('/api/auth/login', { email: admin.email, password: 'Wrong1234' })).json().code).toBe('INVALID_CREDENTIALS');
    expect((await login('/api/auth/teacher/login', { email: teacher.email, password: 'Wrong1234' })).json().code).toBe('INVALID_CREDENTIALS');
    await app.prisma.teacher.update({ where: { id: teacher.id }, data: { lockedUntil: new Date(Date.now() + 10 * 60_000) } });
    const locked = await login('/api/auth/teacher/login', { email: teacher.email, password: PASSWORD });
    expect(locked.statusCode).toBe(423);
    expect(locked.json()).toMatchObject({ code: 'ACCOUNT_LOCKED', minutes: 10 });
    expect(locked.json().message).toBe('Account locked. Try again in 10 minutes.');
  });
});
