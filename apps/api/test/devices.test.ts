import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, buildTestApp, resetDb, createStudent, createAdmin, bearer, SCHOOL_IP, MOBILE, PASSWORD } from './helpers';

// M1-04: DeviceToken + /api/devices, logout removes the device.

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); });

const TOKEN = 'ExponentPushToken[abcDEF123]';
const MASKED = 'ExponentPushToken[abcD…F123]';
const valid = { token: TOKEN, platform: 'ios', appVersion: '1.0.0', locale: 'ru' };

const post = (h: Record<string, string>, payload: unknown) =>
  app.inject({ method: 'POST', url: '/api/devices', headers: { ...MOBILE, ...h }, payload: payload as object });
const list = async (h: Record<string, string>) =>
  (await app.inject({ method: 'GET', url: '/api/devices', headers: { ...MOBILE, ...h } })).json().data as Array<Record<string, unknown>>;

describe('POST /api/devices', () => {
  it('registers the device; GET shows it', async () => {
    const st = await createStudent(app.prisma);
    const h = bearer(app, st.id, 'student');
    const res = await post(h, valid);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ token: MASKED, platform: 'ios', appVersion: '1.0.0', locale: 'ru' });
    const devices = await list(h);
    expect(devices).toHaveLength(1);
    expect(devices[0]).toMatchObject({ token: MASKED, platform: 'ios', locale: 'ru' });
    expect(JSON.stringify(devices)).not.toContain(TOKEN); // never the raw token
    const row = await app.prisma.deviceToken.findUnique({ where: { token: TOKEN } });
    expect(row).toMatchObject({ userId: st.id, userType: 'student' });
  });

  it('upsert by token: re-registering updates the row (no duplicates)', async () => {
    const st = await createStudent(app.prisma);
    const h = bearer(app, st.id, 'student');
    await post(h, valid);
    const res = await post(h, { ...valid, platform: 'ios', appVersion: '1.1.0', locale: 'en' });
    expect(res.statusCode).toBe(200);
    const devices = await list(h);
    expect(devices).toHaveLength(1);
    expect(devices[0]).toMatchObject({ appVersion: '1.1.0', locale: 'en' });
  });

  it('the same phone moves to the account that registered it last', async () => {
    const a = await createStudent(app.prisma);
    const b = await createStudent(app.prisma);
    await post(bearer(app, a.id, 'student'), valid);
    await post(bearer(app, b.id, 'student'), valid);
    expect(await list(bearer(app, a.id, 'student'))).toHaveLength(0);
    expect(await list(bearer(app, b.id, 'student'))).toHaveLength(1);
  });

  it('locale falls back to Accept-Language, then az; ExpoPushToken form accepted', async () => {
    const st = await createStudent(app.prisma);
    const h = bearer(app, st.id, 'student');
    await post({ ...h, 'accept-language': 'ru-RU,ru;q=0.9' }, { token: 'ExpoPushToken[x1]', platform: 'android' });
    await post({ ...h, 'accept-language': 'de' }, { token: 'ExpoPushToken[x2]', platform: 'android' });
    const rows = await app.prisma.deviceToken.findMany({ where: { userId: st.id }, orderBy: { token: 'asc' } });
    expect(rows.map((r) => r.locale)).toEqual(['ru', 'az']);
  });

  it('keeps at most 10 devices per user (least recently seen dropped)', async () => {
    const st = await createStudent(app.prisma);
    const h = bearer(app, st.id, 'student');
    for (let i = 0; i < 11; i++) await post(h, { token: `ExponentPushToken[d${i}]`, platform: 'android' });
    const devices = await list(h);
    expect(devices).toHaveLength(10);
    expect(await app.prisma.deviceToken.count({ where: { token: 'ExponentPushToken[d0]' } })).toBe(0);
  });

  it.each([
    [{ ...valid, token: 'not-a-token' }, 'INVALID_PUSH_TOKEN'],
    [{ ...valid, token: undefined }, 'INVALID_PUSH_TOKEN'],
    [{ ...valid, platform: 'web' }, 'INVALID_PLATFORM'],
    [{ ...valid, appVersion: 'v1' }, 'INVALID_APP_VERSION'],
    [{ ...valid, locale: 'de' }, 'INVALID_LOCALE'],
  ])('400 %j → %s (nothing stored)', async (payload, code) => {
    const st = await createStudent(app.prisma);
    const res = await post(bearer(app, st.id, 'student'), payload);
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe(code);
    expect(await app.prisma.deviceToken.count()).toBe(0);
  });

  it('401 without a token, 403 for a non-student', async () => {
    expect((await post({}, valid)).statusCode).toBe(401);
    const admin = await createAdmin(app.prisma);
    expect((await post(bearer(app, admin.id, 'admin', 'ADMIN'), valid)).statusCode).toBe(403);
  });

  it('403 PASSWORD_CHANGE_REQUIRED while the password is temporary', async () => {
    const st = await createStudent(app.prisma, { mustChangePassword: true });
    const res = await post(bearer(app, st.id, 'student'), valid);
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('PASSWORD_CHANGE_REQUIRED');
  });
});

describe('DELETE /api/devices/:token', () => {
  it('204 and the device is gone', async () => {
    const st = await createStudent(app.prisma);
    const h = bearer(app, st.id, 'student');
    await post(h, valid);
    const res = await app.inject({ method: 'DELETE', url: `/api/devices/${encodeURIComponent(TOKEN)}`, headers: { ...MOBILE, ...h } });
    expect(res.statusCode).toBe(204);
    expect(await list(h)).toHaveLength(0);
  });

  it("204 but another user's device is not touched", async () => {
    const a = await createStudent(app.prisma);
    const b = await createStudent(app.prisma);
    await post(bearer(app, a.id, 'student'), valid);
    const res = await app.inject({ method: 'DELETE', url: `/api/devices/${encodeURIComponent(TOKEN)}`, headers: bearer(app, b.id, 'student') });
    expect(res.statusCode).toBe(204);
    expect(await list(bearer(app, a.id, 'student'))).toHaveLength(1);
  });

  it('401 without a token', async () => {
    const res = await app.inject({ method: 'DELETE', url: `/api/devices/${encodeURIComponent(TOKEN)}` });
    expect(res.statusCode).toBe(401);
  });
});

describe('logout removes the device token', () => {
  it('POST /api/auth/logout { refreshToken, deviceToken } (mobile)', async () => {
    const st = await createStudent(app.prisma);
    const login = (await app.inject({
      method: 'POST', url: '/api/auth/unified-login', headers: MOBILE, payload: { email: st.email, password: PASSWORD }, remoteAddress: SCHOOL_IP,
    })).json().data;
    const h = { authorization: `Bearer ${login.token}` };
    await post(h, valid);
    const res = await app.inject({
      method: 'POST', url: '/api/auth/logout', headers: { ...MOBILE, ...h }, payload: { refreshToken: login.refreshToken, deviceToken: TOKEN },
    });
    expect(res.statusCode).toBe(200);
    expect(await app.prisma.deviceToken.count({ where: { userId: st.id } })).toBe(0);
  });

  it('works with an expired access token (owner taken from the refresh token)', async () => {
    const st = await createStudent(app.prisma);
    const login = (await app.inject({
      method: 'POST', url: '/api/auth/unified-login', headers: MOBILE, payload: { email: st.email, password: PASSWORD }, remoteAddress: SCHOOL_IP,
    })).json().data;
    await post({ authorization: `Bearer ${login.token}` }, valid);
    const res = await app.inject({
      method: 'POST', url: '/api/auth/logout', headers: MOBILE, payload: { refreshToken: login.refreshToken, deviceToken: TOKEN },
    });
    expect(res.statusCode).toBe(200);
    expect(await app.prisma.deviceToken.count()).toBe(0);
  });

  it("does not remove another user's device", async () => {
    const a = await createStudent(app.prisma);
    const b = await createStudent(app.prisma);
    await post(bearer(app, a.id, 'student'), valid);
    await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { ...MOBILE, ...bearer(app, b.id, 'student') }, payload: { deviceToken: TOKEN } });
    expect(await app.prisma.deviceToken.count()).toBe(1);
  });

  it('admin deactivation removes the devices', async () => {
    const admin = await createAdmin(app.prisma);
    const st = await createStudent(app.prisma);
    await post(bearer(app, st.id, 'student'), valid);
    await app.inject({ method: 'PUT', url: `/api/admin/students/${st.id}`, headers: bearer(app, admin.id, 'admin', 'ADMIN'), payload: { isActive: false } });
    expect(await app.prisma.deviceToken.count()).toBe(0);
  });
});

describe('Review-15: student deletion', () => {
  it('DELETE /api/admin/students/:id removes the push devices and sessions; other students keep theirs', async () => {
    const admin = await createAdmin(app.prisma);
    const st = await createStudent(app.prisma);
    const other = await createStudent(app.prisma);
    await post(bearer(app, st.id, 'student'), valid);
    await post(bearer(app, other.id, 'student'), { ...valid, token: 'ExponentPushToken[other1]' });
    await app.prisma.refreshToken.create({ data: { token: 'h1', userId: st.id, userType: 'student', family: 'f1', expiresAt: new Date(Date.now() + 3600_000) } });
    const res = await app.inject({ method: 'DELETE', url: `/api/admin/students/${st.id}`, headers: bearer(app, admin.id, 'admin', 'ADMIN') });
    expect(res.statusCode).toBe(200);
    expect(await app.prisma.deviceToken.count({ where: { userId: st.id } })).toBe(0);
    expect(await app.prisma.refreshToken.count({ where: { userId: st.id, revokedAt: null } })).toBe(0);
    expect(await app.prisma.deviceToken.count({ where: { userId: other.id } })).toBe(1);
  });

  it('404 for an unknown student (nothing removed)', async () => {
    const admin = await createAdmin(app.prisma);
    const st = await createStudent(app.prisma);
    await post(bearer(app, st.id, 'student'), valid);
    const res = await app.inject({ method: 'DELETE', url: '/api/admin/students/nope', headers: bearer(app, admin.id, 'admin', 'ADMIN') });
    expect(res.statusCode).toBe(404);
    expect(await app.prisma.deviceToken.count()).toBe(1);
  });
});

describe('Review-10: view-as mode', () => {
  // the real view-as transport: the view-as cookie + the X-View-As header
  const asView = (studentId: string) => ({
    headers: { 'x-view-as': studentId },
    cookies: { futureup_viewas: app.jwt.sign({ id: studentId, role: 'student', type: 'student', viewAs: { byId: 'admin-1', byType: 'admin', byRole: 'ADMIN' }, readOnly: true }) },
  });

  it('every /api/devices call is 403 VIEW_AS_FORBIDDEN (GET too); the normal session still works', async () => {
    const st = await createStudent(app.prisma);
    await post(bearer(app, st.id, 'student'), valid);
    for (const [method, url] of [['GET', '/api/devices'], ['POST', '/api/devices'], ['DELETE', `/api/devices/${encodeURIComponent(TOKEN)}`]] as const) {
      const res = await app.inject({ method, url, ...asView(st.id), ...(method === 'POST' ? { payload: valid } : {}) });
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe('VIEW_AS_FORBIDDEN');
    }
    expect(await app.prisma.deviceToken.count()).toBe(1);
    expect(await list(bearer(app, st.id, 'student'))).toHaveLength(1);
  });

  it('GET /api/student/habit in view-as creates and settles nothing', async () => {
    const st = await createStudent(app.prisma);
    const res = await app.inject({ method: 'GET', url: '/api/student/habit', ...asView(st.id) });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ streak: 0, dailyGoal: { type: 'minutes', value: 10 } });
    expect(await app.prisma.studentHabit.count()).toBe(0);
    expect(await app.prisma.studyDay.count()).toBe(0);
  });

  it('view-as shows the same streak as the student, without writing (freeze not spent)', async () => {
    const { habitView, recordStudy } = await import('../src/utils/habit.js');
    const st = await createStudent(app.prisma);
    const day0 = new Date(Date.now() - 3 * 86400_000);
    await habitView(app.prisma, st.id, new Date(day0.getTime() - 86400_000));
    await recordStudy(app.prisma, st.id, { seconds: 600 }, day0);
    await app.prisma.studentHabit.update({ where: { studentId: st.id }, data: { freezes: 2 } });
    const before = await app.prisma.studentHabit.findUniqueOrThrow({ where: { studentId: st.id } });
    const res = (await app.inject({ method: 'GET', url: '/api/student/habit', ...asView(st.id) })).json().data;
    const after = await app.prisma.studentHabit.findUniqueOrThrow({ where: { studentId: st.id } });
    expect(after).toEqual(before);
    expect(await app.prisma.studyDay.count({ where: { frozen: true } })).toBe(0);
    const real = await habitView(app.prisma, st.id);
    expect(res.streak).toBe(real.streak);
    expect(res.freezes).toBe(real.freezes);
  });
});
