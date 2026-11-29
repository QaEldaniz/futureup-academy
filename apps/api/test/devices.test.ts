import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, buildTestApp, resetDb, createStudent, createAdmin, bearer, randomIp, MOBILE, PASSWORD } from './helpers';

// M1-04: DeviceToken + /api/devices, logout removes the device.

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); });

const TOKEN = 'ExponentPushToken[abcDEF123]';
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
    expect(res.json().data).toMatchObject({ token: TOKEN, platform: 'ios', appVersion: '1.0.0', locale: 'ru' });
    const devices = await list(h);
    expect(devices).toHaveLength(1);
    expect(devices[0]).toMatchObject({ token: TOKEN, platform: 'ios', locale: 'ru' });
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
    expect(devices.map((d) => d.token)).not.toContain('ExponentPushToken[d0]');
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
      method: 'POST', url: '/api/auth/unified-login', headers: MOBILE, payload: { email: st.email, password: PASSWORD }, remoteAddress: randomIp(),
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
      method: 'POST', url: '/api/auth/unified-login', headers: MOBILE, payload: { email: st.email, password: PASSWORD }, remoteAddress: randomIp(),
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
