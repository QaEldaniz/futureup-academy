import crypto from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, buildTestApp, resetDb, createStudent, createAdmin, bearer, SCHOOL_IP, MOBILE, PASSWORD } from './helpers';
import { installFakePush, flushPushes, FakePush } from './push-fake';
import { notify } from '../src/utils/notify.js';
import { loginAttempts } from '../src/routes/auth.routes.js';

// Review-2: push devices belong to the session (refresh-token family) and die with it.

let app: App;
let push: FakePush;
beforeAll(async () => { app = await buildTestApp(); push = installFakePush(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); push.reset(); loginAttempts.reset(); });

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const NEW = 'NewSecret456';

/** Mobile login + device registration; returns the session. */
async function phone(email: string, token: string) {
  const d = (await app.inject({
    method: 'POST', url: '/api/auth/unified-login', headers: MOBILE, payload: { email, password: PASSWORD }, remoteAddress: SCHOOL_IP,
  })).json().data as { token: string; refreshToken: string };
  const reg = await app.inject({
    method: 'POST', url: '/api/devices', headers: { ...MOBILE, authorization: `Bearer ${d.token}` }, payload: { token, platform: 'ios' },
  });
  expect(reg.statusCode).toBe(200);
  return d;
}
const devices = (userId: string) => app.prisma.deviceToken.findMany({ where: { userId }, orderBy: { token: 'asc' } });
const pushTo = async (userId: string) => {
  await notify(app.prisma, { recipients: [{ userId, userType: 'student' }], type: 'SYSTEM', title: 't', message: 'm' });
  await flushPushes();
};

describe('device ↔ session', () => {
  it('the device is bound to the refresh-token family of the login', async () => {
    const st = await createStudent(app.prisma);
    const s = await phone(st.email, 'ExponentPushToken[a]');
    const fam = (await app.prisma.refreshToken.findUnique({ where: { token: sha256(s.refreshToken) } }))!.family;
    expect((await devices(st.id))[0].family).toBe(fam);
  });

  it('password reset → the old device gets no more pushes', async () => {
    const st = await createStudent(app.prisma);
    await phone(st.email, 'ExponentPushToken[old]');
    await pushTo(st.id);
    expect(push.to('ExponentPushToken[old]')).toHaveLength(1);

    await app.inject({ method: 'POST', url: '/api/auth/forgot-password', payload: { email: st.email }, remoteAddress: SCHOOL_IP });
    const vt = await app.prisma.verificationToken.findFirst({ where: { email: st.email, type: 'PASSWORD_RESET', used: false } });
    const reset = await app.inject({
      method: 'POST', url: '/api/auth/reset-password', payload: { email: st.email, code: vt!.code, newPassword: NEW }, remoteAddress: SCHOOL_IP,
    });
    expect(reset.statusCode).toBe(200);
    expect(await devices(st.id)).toHaveLength(0);
    push.reset();
    await pushTo(st.id);
    expect(push.sent).toHaveLength(0);
  });

  it('change-password on phone A keeps phone A, removes phone B', async () => {
    const st = await createStudent(app.prisma);
    const a = await phone(st.email, 'ExponentPushToken[A]');
    await phone(st.email, 'ExponentPushToken[B]');
    const res = await app.inject({
      method: 'POST', url: '/api/auth/change-password', headers: { ...MOBILE, authorization: `Bearer ${a.token}` },
      payload: { currentPassword: PASSWORD, newPassword: NEW, refreshToken: a.refreshToken },
    });
    expect(res.statusCode).toBe(200);
    expect((await devices(st.id)).map((d) => d.token)).toEqual(['ExponentPushToken[A]']);
  });

  it('refresh-token reuse removes the devices of that session only', async () => {
    const st = await createStudent(app.prisma);
    const a = await phone(st.email, 'ExponentPushToken[A]');
    await phone(st.email, 'ExponentPushToken[B]');
    await app.inject({ method: 'POST', url: '/api/auth/refresh', headers: MOBILE, payload: { refreshToken: a.refreshToken } });
    // the stolen, already rotated token is replayed
    // a replay later than the 30 s race window (Review-3)
    await app.prisma.refreshToken.updateMany({ where: { token: sha256(a.refreshToken) }, data: { revokedAt: new Date(Date.now() - 60_000) } });
    const replay = await app.inject({ method: 'POST', url: '/api/auth/refresh', headers: MOBILE, payload: { refreshToken: a.refreshToken } });
    expect(replay.statusCode).toBe(401);
    expect((await devices(st.id)).map((d) => d.token)).toEqual(['ExponentPushToken[B]']);
  });

  it('admin-set password removes the devices; a plain edit keeps them', async () => {
    const admin = await createAdmin(app.prisma);
    const st = await createStudent(app.prisma);
    await phone(st.email, 'ExponentPushToken[x]');
    const h = bearer(app, admin.id, 'admin', 'ADMIN');
    await app.inject({ method: 'PUT', url: `/api/admin/students/${st.id}`, headers: h, payload: { name: 'Renamed' } });
    expect(await devices(st.id)).toHaveLength(1);
    await app.inject({ method: 'PUT', url: `/api/admin/students/${st.id}`, headers: h, payload: { password: 'Temp12345' } });
    expect(await devices(st.id)).toHaveLength(0);
  });

  it("another student's devices are not touched", async () => {
    const a = await createStudent(app.prisma);
    const b = await createStudent(app.prisma);
    await phone(a.email, 'ExponentPushToken[a]');
    await phone(b.email, 'ExponentPushToken[b]');
    await app.inject({
      method: 'POST', url: '/api/auth/change-password', headers: bearer(app, a.id, 'student'), payload: { currentPassword: PASSWORD, newPassword: NEW },
    });
    expect(await devices(a.id)).toHaveLength(0);
    expect(await devices(b.id)).toHaveLength(1);
  });
});
