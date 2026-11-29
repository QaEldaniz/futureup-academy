import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, buildTestApp, resetDb, createStudent, bearer, SCHOOL_IP, webLogin, MOBILE, PASSWORD } from './helpers';
import { setFileStorage } from '../src/utils/file-storage.js';

// M1-11: per-student rate limits on uploads and devices; audit of mobile logins.

let app: App;
beforeAll(async () => {
  app = await buildTestApp();
  setFileStorage({ configured: () => true, upload: async (_b, o) => ({ url: `https://res.cloudinary.com/x/${o.publicId}`, publicId: o.publicId }), signedUrl: () => 'https://signed.test' });
});
afterAll(async () => { setFileStorage(null); await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); });

function pdfUpload(h: Record<string, string>) {
  const boundary = 'b0undary';
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-1.4\n`),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return app.inject({
    method: 'POST', url: '/api/student/uploads', payload,
    headers: { ...h, 'content-type': `multipart/form-data; boundary=${boundary}` }, remoteAddress: '10.9.9.9',
  });
}

describe('rate limits (per student, not per IP)', () => {
  it('uploads: 10 per minute, the 11th → 429; another student behind the same IP is not affected', async () => {
    const a = await createStudent(app.prisma);
    const b = await createStudent(app.prisma);
    const ha = bearer(app, a.id, 'student');
    for (let i = 0; i < 10; i++) expect((await pdfUpload(ha)).statusCode).toBe(200);
    expect((await pdfUpload(ha)).statusCode).toBe(429);
    expect((await pdfUpload(bearer(app, b.id, 'student'))).statusCode).toBe(200);
  });

  it('devices: 20 per minute, the 21st → 429', async () => {
    const a = await createStudent(app.prisma);
    const h = bearer(app, a.id, 'student');
    const reg = (i: number) => app.inject({
      method: 'POST', url: '/api/devices', headers: h, payload: { token: `ExponentPushToken[r${i}]`, platform: 'ios' }, remoteAddress: '10.9.9.8',
    });
    for (let i = 0; i < 20; i++) expect((await reg(i)).statusCode).toBe(200);
    expect((await reg(20)).statusCode).toBe(429);
  });
});

describe('audit of mobile logins', () => {
  it('LOGIN_SUCCESS / TOKEN_REFRESH / LOGOUT keep the user agent and { client: mobile, appVersion }', async () => {
    const st = await createStudent(app.prisma);
    const login = await app.inject({
      method: 'POST', url: '/api/auth/unified-login', headers: { ...MOBILE, 'x-app-version': '1.2.3' },
      payload: { email: st.email, password: PASSWORD }, remoteAddress: SCHOOL_IP,
    });
    const { token, refreshToken } = login.json().data;
    await app.inject({ method: 'POST', url: '/api/auth/refresh', headers: { ...MOBILE, 'x-app-version': '1.2.3' }, payload: { refreshToken } });
    await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { ...MOBILE, authorization: `Bearer ${token}` }, payload: {} });

    const rows = await app.prisma.auditLog.findMany({ where: { userId: st.id }, orderBy: { createdAt: 'asc' } });
    const byEvent = Object.fromEntries(rows.map((r) => [r.event, r]));
    expect(byEvent.LOGIN_SUCCESS).toMatchObject({ userAgent: MOBILE['user-agent'], metadata: { client: 'mobile', appVersion: '1.2.3' } });
    expect(byEvent.TOKEN_REFRESH.metadata).toEqual({ client: 'mobile', appVersion: '1.2.3' });
    expect(byEvent.LOGOUT.metadata).toEqual({ client: 'mobile', appVersion: '1.0.0' });
  });

  it('a malformed app version is stored as null; web logins have no client metadata', async () => {
    const st = await createStudent(app.prisma);
    await app.inject({
      method: 'POST', url: '/api/auth/unified-login', headers: { ...MOBILE, 'x-app-version': '<script>' },
      payload: { email: st.email, password: PASSWORD }, remoteAddress: SCHOOL_IP,
    });
    const web = await createStudent(app.prisma);
    await webLogin(app, web.email);
    const m = await app.prisma.auditLog.findFirst({ where: { userId: st.id, event: 'LOGIN_SUCCESS' } });
    expect(m?.metadata).toEqual({ client: 'mobile', appVersion: null });
    const w = await app.prisma.auditLog.findFirst({ where: { userId: web.id, event: 'LOGIN_SUCCESS' } });
    expect(w?.metadata).toBeNull();
  });

  it('failed mobile logins are audited with the client too', async () => {
    const st = await createStudent(app.prisma);
    await app.inject({ method: 'POST', url: '/api/auth/unified-login', headers: MOBILE, payload: { email: st.email, password: 'Wrong12345' }, remoteAddress: SCHOOL_IP });
    const f = await app.prisma.auditLog.findFirst({ where: { userId: st.id, event: 'LOGIN_FAILED' } });
    expect(f?.metadata).toMatchObject({ reason: 'invalid_password', client: 'mobile', appVersion: '1.0.0' });
  });
});
