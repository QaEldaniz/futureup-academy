import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, buildTestApp, resetDb, createStudent, createAdmin, bearer, randomIp, webLogin } from './helpers';

// Each request comes from its own IP: forgot/reset are limited to 5 per minute per IP.
// QA: forgot-password did nothing for accounts created by the school (emailVerified never set);
// reset-password must follow the same password policy as change-password.

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); });

const NEW = 'NewSecret456';
const forgot = (email: string) =>
  app.inject({ method: 'POST', url: '/api/auth/forgot-password', payload: { email }, remoteAddress: randomIp() });
const reset = (email: string, code: string, newPassword: string) =>
  app.inject({ method: 'POST', url: '/api/auth/reset-password', payload: { email, code, newPassword }, remoteAddress: randomIp() });
const codeFor = (email: string) =>
  app.prisma.verificationToken.findFirst({ where: { email, type: 'PASSWORD_RESET', used: false }, orderBy: { createdAt: 'desc' } });

describe('forgot-password for school-created accounts', () => {
  it('student without emailVerified (created by the school) gets a code and can reset; address becomes verified', async () => {
    const st = await createStudent(app.prisma, { emailVerified: false });
    expect((await app.prisma.student.findUniqueOrThrow({ where: { id: st.id } })).emailVerified).toBe(false);
    const res = await forgot(st.email);
    expect(res.statusCode).toBe(200);
    const vt = await codeFor(st.email);
    expect(vt?.userType).toBe('student');
    const r = await reset(st.email, vt!.code, NEW);
    expect(r.statusCode).toBe(200);
    expect((await app.prisma.student.findUniqueOrThrow({ where: { id: st.id } })).emailVerified).toBe(true);
    expect((await webLogin(app, st.email, NEW)).res.statusCode).toBe(200);
  });

  it('same response for an unknown e-mail and an inactive account (no enumeration), no code created', async () => {
    const st = await createStudent(app.prisma, { emailVerified: false, isActive: false });
    const known = await createStudent(app.prisma);
    const a = await forgot('nobody@test.local');
    const b = await forgot(st.email);
    const c = await forgot(known.email);
    expect(a.statusCode).toBe(200);
    expect(a.json()).toEqual(b.json());
    expect(a.json()).toEqual(c.json());
    expect(await codeFor('nobody@test.local')).toBeNull();
    expect(await codeFor(st.email)).toBeNull();
    expect(await codeFor(known.email)).not.toBeNull();
  });

  it('admin-created student and parent are stored with emailVerified: true', async () => {
    const admin = await createAdmin(app.prisma);
    const s = await app.inject({
      method: 'POST', url: '/api/admin/students', headers: bearer(app, admin.id, 'admin', 'ADMIN'),
      payload: { name: 'New', email: 'new-student@test.local', password: 'Temp1234' },
    });
    expect(s.statusCode).toBeLessThan(300);
    expect((await app.prisma.student.findUniqueOrThrow({ where: { email: 'new-student@test.local' } })).emailVerified).toBe(true);
    const p = await app.inject({
      method: 'POST', url: '/api/admin/parents', headers: bearer(app, admin.id, 'admin', 'ADMIN'),
      payload: { nameAz: 'Valideyn', email: 'new-parent@test.local', password: 'Temp1234' },
    });
    expect(p.statusCode).toBeLessThan(300);
    expect((await app.prisma.parent.findUniqueOrThrow({ where: { email: 'new-parent@test.local' } })).emailVerified).toBe(true);
  });
});

describe('reset-password password policy', () => {
  for (const [pw, code] of [['short1', 'PASSWORD_TOO_SHORT'], ['onlyletters', 'PASSWORD_NEEDS_DIGIT'], ['12345678', 'PASSWORD_NEEDS_LETTER'], [`a1${'x'.repeat(130)}`, 'PASSWORD_TOO_LONG']] as const) {
    it(`${code} → 400, code stays valid, password unchanged`, async () => {
      const st = await createStudent(app.prisma);
      await forgot(st.email);
      const vt = await codeFor(st.email);
      const r = await reset(st.email, vt!.code, pw);
      expect(r.statusCode).toBe(400);
      expect(r.json().code).toBe(code);
      // the code was not consumed: a valid password with the same code works
      expect((await reset(st.email, vt!.code, NEW)).statusCode).toBe(200);
    });
  }

  it('wrong code → 400 (unchanged behavior)', async () => {
    const st = await createStudent(app.prisma);
    await forgot(st.email);
    const r = await reset(st.email, '000000', NEW);
    expect(r.statusCode).toBe(400);
    expect(r.json().message).toBe('Invalid or expired code');
  });
});
