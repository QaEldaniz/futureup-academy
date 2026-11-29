import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  App, buildTestApp, resetDb, createStudent, createAdmin, createTeacher, bearer, randomIp, webLogin,
} from './helpers';
import { installFakePush, type FakePush } from './push-fake';
import { APP_CONFIG_DEFAULTS } from '../src/routes/app-config.routes.js';
import { TEST_PUSHES_PER_MINUTE, TEST_PUSH_DEFAULTS } from '../src/routes/admin-mobile.routes.js';

// Admin side of the mobile app: /api/admin/mobile/* (page /admin/mobile).

let app: App;
let push: FakePush;
beforeAll(async () => { app = await buildTestApp(); push = installFakePush(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); push.reset(); });

const BASE = '/api/admin/mobile';
type Method = 'GET' | 'PUT' | 'POST';

/** Every request from its own IP: the global per-IP limit (100/min) must not interfere. */
const req = (method: Method, url: string, headers: Record<string, string> = {}, payload?: unknown) =>
  app.inject({ method, url, headers, payload: payload as object | undefined, remoteAddress: randomIp() });

async function adminH(role: 'ADMIN' | 'SUPER_ADMIN' = 'ADMIN') {
  const a = await createAdmin(app.prisma, { role });
  return { admin: a, h: bearer(app, a.id, 'admin', role) };
}

const VALID = {
  minVersion: '1.2.0',
  latestVersion: '1.3.1',
  storeUrls: { ios: 'https://apps.apple.com/app/id123', android: 'https://play.google.com/store/apps/details?id=az.futureup.app' },
  features: { ...APP_CONFIG_DEFAULTS.features, aiTutor: true, leagues: false },
};

const appConfig = async () => (await req('GET', '/api/app/config')).json().data;
const storedConfig = async () => (await app.prisma.siteSetting.findUnique({ where: { key: 'app.config' } }))?.value ?? null;

async function addDevice(userId: string, token: string, data: Partial<{ platform: string; appVersion: string | null; locale: string; lastSeenAt: Date }> = {}) {
  return app.prisma.deviceToken.create({
    data: { userId, userType: 'student', token, platform: data.platform ?? 'ios', appVersion: data.appVersion === undefined ? '1.0.0' : data.appVersion, locale: data.locale ?? 'az', lastSeenAt: data.lastSeenAt ?? new Date() },
  });
}

// ---------------------------------------------------------------------------------------------

describe('access: ADMIN / SUPER_ADMIN only (role re-read from the database)', () => {
  const endpoints: Array<[Method, string, unknown?]> = [
    ['GET', `${BASE}/config`],
    ['PUT', `${BASE}/config`, VALID],
    ['GET', `${BASE}/devices/summary`],
    ['GET', `${BASE}/devices`],
    ['POST', `${BASE}/test-push`, { studentId: 'x' }],
    ['GET', `${BASE}/delete-requests`],
    ['POST', `${BASE}/delete-requests/x/process`, { note: 'done' }],
  ];

  it.each(endpoints)('%s %s: 401 without a token', async (method, url, payload) => {
    expect((await req(method, url, {}, payload)).statusCode).toBe(401);
  });

  it.each(endpoints)('%s %s: 403 for student, teacher, CEO, EDITOR and a deactivated admin', async (method, url, payload) => {
    const st = await createStudent(app.prisma);
    const teacher = await createTeacher(app.prisma);
    const ceo = await app.prisma.user.create({ data: { name: 'CEO', email: `ceo-${st.id}@test.local`, password: 'x', role: 'CEO' } });
    const editor = await createAdmin(app.prisma, { role: 'EDITOR' });
    const off = await app.prisma.user.create({ data: { name: 'Off', email: `off-${st.id}@test.local`, password: 'x', role: 'ADMIN', isActive: false } });
    for (const h of [
      bearer(app, st.id, 'student'),
      bearer(app, teacher.id, 'teacher'),
      bearer(app, ceo.id, 'admin', 'ADMIN'), // the token claims ADMIN, the database says CEO
      bearer(app, editor.id, 'admin', 'ADMIN'),
      bearer(app, off.id, 'admin', 'ADMIN'),
    ]) {
      expect((await req(method, url, h, payload)).statusCode).toBe(403);
    }
  });

  it('a refused PUT / test push changes nothing', async () => {
    const ceo = await app.prisma.user.create({ data: { name: 'CEO', email: 'ceo@test.local', password: 'x', role: 'CEO' } });
    const st = await createStudent(app.prisma);
    await addDevice(st.id, 'ExponentPushToken[ceo1]');
    const h = bearer(app, ceo.id, 'admin', 'CEO');
    expect((await req('PUT', `${BASE}/config`, h, VALID)).statusCode).toBe(403);
    expect((await req('POST', `${BASE}/test-push`, h, { studentId: st.id })).statusCode).toBe(403);
    expect(await storedConfig()).toBeNull();
    expect(await app.prisma.notification.count()).toBe(0);
    expect(push.sent).toHaveLength(0);
  });

  it('SUPER_ADMIN has access too', async () => {
    const { h } = await adminH('SUPER_ADMIN');
    expect((await req('GET', `${BASE}/config`, h)).statusCode).toBe(200);
    expect((await req('PUT', `${BASE}/config`, h, VALID)).statusCode).toBe(200);
  });

  it('web (cookie) admin: CSRF required for PUT', async () => {
    const admin = await createAdmin(app.prisma);
    const { cookies } = await webLogin(app, admin.email);
    expect(cookies.futureup_token).toBeTruthy();
    const noCsrf = await app.inject({ method: 'PUT', url: `${BASE}/config`, cookies: { futureup_token: cookies.futureup_token }, payload: VALID });
    expect(noCsrf.statusCode).toBe(403);
    const ok = await app.inject({
      method: 'PUT', url: `${BASE}/config`, payload: VALID,
      cookies: { futureup_token: cookies.futureup_token, futureup_csrf: cookies.futureup_csrf }, headers: { 'x-csrf-token': cookies.futureup_csrf },
    });
    expect(ok.statusCode).toBe(200);
  });
});

// ---------------------------------------------------------------------------------------------

describe('GET / PUT /config', () => {
  it('nothing stored → the code defaults, no last change', async () => {
    const { h } = await adminH();
    const res = await req('GET', `${BASE}/config`, h);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({ config: APP_CONFIG_DEFAULTS, defaults: APP_CONFIG_DEFAULTS, stored: false, lastChange: null });
  });

  it('PUT → GET /api/app/config (what the app reads) and GET /config reflect it; audited with the changes', async () => {
    const { admin, h } = await adminH();
    const put = await req('PUT', `${BASE}/config`, h, VALID);
    expect(put.statusCode).toBe(200);
    expect(put.json().data.config).toEqual(VALID);

    // state: the public endpoint of the app
    expect(await appConfig()).toEqual(VALID);
    // state: the admin view
    const view = (await req('GET', `${BASE}/config`, h)).json().data;
    expect(view).toMatchObject({ config: VALID, stored: true, lastChange: { by: admin.email } });

    const audit = await app.prisma.auditLog.findMany({ where: { event: 'APP_CONFIG_UPDATED' } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ userId: admin.id, userType: 'admin', email: admin.email });
    expect((audit[0].metadata as { changed: string[] }).changed).toEqual([
      'minVersion', 'latestVersion', 'storeUrls.ios', 'storeUrls.android', 'features.aiTutor', 'features.leagues',
    ]);
  });

  it('saving the same values again is not audited again; trimmed values are stored', async () => {
    const { h } = await adminH();
    await req('PUT', `${BASE}/config`, h, VALID);
    const again = await req('PUT', `${BASE}/config`, h, { ...VALID, minVersion: ' 1.2.0 ', storeUrls: { ios: ` ${VALID.storeUrls.ios} `, android: VALID.storeUrls.android } });
    expect(again.statusCode).toBe(200);
    expect(await app.prisma.auditLog.count({ where: { event: 'APP_CONFIG_UPDATED' } })).toBe(1);
    expect(JSON.parse((await storedConfig())!)).toEqual(VALID);
  });

  it('empty store URL = no link yet; a default flag left out keeps its default value; latest = min is fine', async () => {
    const { h } = await adminH();
    const body = { minVersion: '2.0.0', latestVersion: '2.0.0', storeUrls: { ios: '', android: '' }, features: { aiTutor: true } };
    expect((await req('PUT', `${BASE}/config`, h, body)).statusCode).toBe(200);
    expect(await appConfig()).toEqual({
      minVersion: '2.0.0', latestVersion: '2.0.0', storeUrls: { ios: '', android: '' },
      features: { ...APP_CONFIG_DEFAULTS.features, aiTutor: true },
    });
  });

  it('a feature flag can be removed: the next GET no longer has it', async () => {
    const { h } = await adminH();
    await req('PUT', `${BASE}/config`, h, VALID);
    const { leagues: _removed, ...features } = VALID.features;
    expect((await req('PUT', `${BASE}/config`, h, { ...VALID, features })).statusCode).toBe(200);
    expect((await appConfig()).features).not.toHaveProperty('leagues');
  });

  const tooMany = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`f${i}`, true]));
  it.each([
    ['body is an array', [1, 2], 'INVALID_BODY'],
    ['minVersion 1.0', { ...VALID, minVersion: '1.0' }, 'INVALID_MIN_VERSION'],
    ['minVersion v1.0.0', { ...VALID, minVersion: 'v1.0.0' }, 'INVALID_MIN_VERSION'],
    ['minVersion 01.0.0 (leading zero)', { ...VALID, minVersion: '01.0.0' }, 'INVALID_MIN_VERSION'],
    ['minVersion is a number', { ...VALID, minVersion: 10000 }, 'INVALID_MIN_VERSION'],
    ['latestVersion 1.3', { ...VALID, latestVersion: '1.3' }, 'INVALID_LATEST_VERSION'],
    ['latestVersion missing', { ...VALID, latestVersion: undefined }, 'INVALID_LATEST_VERSION'],
    ['latest 1.9.9 < min 1.10.0', { ...VALID, minVersion: '1.10.0', latestVersion: '1.9.9' }, 'LATEST_BELOW_MIN'],
    ['storeUrls missing', { ...VALID, storeUrls: undefined }, 'INVALID_STORE_URL'],
    ['iOS URL over http', { ...VALID, storeUrls: { ...VALID.storeUrls, ios: 'http://apps.apple.com/app/id1' } }, 'INVALID_STORE_URL'],
    ['Android javascript: URL', { ...VALID, storeUrls: { ...VALID.storeUrls, android: 'javascript:alert(1)' } }, 'INVALID_STORE_URL'],
    ['URL over 500 characters', { ...VALID, storeUrls: { ...VALID.storeUrls, android: `https://x.az/${'a'.repeat(500)}` } }, 'INVALID_STORE_URL'],
    ['features is an array', { ...VALID, features: [true] }, 'INVALID_FEATURES'],
    ['flag value "yes"', { ...VALID, features: { aiTutor: 'yes' } }, 'INVALID_FEATURES'],
    ['51 flags', { ...VALID, features: tooMany }, 'INVALID_FEATURES'],
    ['flag key with a space', { ...VALID, features: { 'no spaces': true } }, 'INVALID_FEATURE_KEY'],
    ['flag key starting with a digit', { ...VALID, features: { '1abc': true } }, 'INVALID_FEATURE_KEY'],
  ])('400 %s → %s (stored config unchanged)', async (_label, payload, code) => {
    const { h } = await adminH();
    await req('PUT', `${BASE}/config`, h, { ...VALID, minVersion: '1.1.0' });
    const before = await storedConfig();
    const res = await req('PUT', `${BASE}/config`, h, payload);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ success: false, code });
    expect(await storedConfig()).toBe(before);
    expect((await appConfig()).minVersion).toBe('1.1.0');
  });

  it('a broken value written through the generic settings is shown as the effective config', async () => {
    await app.prisma.siteSetting.create({ data: { key: 'app.config', value: '{"minVersion":"oops","features":{"aiTutor":true}}' } });
    const { h } = await adminH();
    const view = (await req('GET', `${BASE}/config`, h)).json().data;
    expect(view.stored).toBe(true);
    expect(view.config).toEqual({ ...APP_CONFIG_DEFAULTS, features: { ...APP_CONFIG_DEFAULTS.features, aiTutor: true } });
  });
});

// ---------------------------------------------------------------------------------------------

describe('devices', () => {
  async function seed() {
    const ali = await createStudent(app.prisma, { name: 'Ali Mammadov', email: 'ali@test.local' });
    const leyla = await createStudent(app.prisma, { name: 'Leyla Aliyeva', email: 'leyla@test.local', isTest: true });
    const old = await createStudent(app.prisma, { name: 'Old Phone', email: 'old@test.local' });
    const day = 24 * 60 * 60 * 1000;
    await addDevice(ali.id, 'ExponentPushToken[ali-ios-AAAAAA]', { platform: 'ios', appVersion: '1.1.0', locale: 'ru', lastSeenAt: new Date(Date.now() - 1000) });
    await addDevice(ali.id, 'ExponentPushToken[ali-android-BBBBBB]', { platform: 'android', appVersion: '1.0.0', lastSeenAt: new Date(Date.now() - 2 * day) });
    await addDevice(leyla.id, 'ExponentPushToken[leyla-CCCCCC]', { platform: 'android', appVersion: '1.1.0', lastSeenAt: new Date(Date.now() - 10 * day) });
    await addDevice(old.id, 'ExponentPushToken[old-DDDDDD]', { platform: 'ios', appVersion: null, lastSeenAt: new Date(Date.now() - 40 * day) });
    // left behind by a deleted student: not counted
    await addDevice('deleted-student-id', 'ExponentPushToken[orphan-EEEEEE]', { platform: 'ios', appVersion: '0.9.0' });
    return { ali, leyla, old };
  }

  it('summary: by platform and by app version, active, below minVersion', async () => {
    await seed();
    const { h } = await adminH();
    await req('PUT', `${BASE}/config`, h, { ...VALID, minVersion: '1.1.0', latestVersion: '1.1.0' });
    const res = await req('GET', `${BASE}/devices/summary`, h);
    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(d).toMatchObject({
      totalDevices: 4, totalStudents: 3, activeLast7d: 2, activeLast30d: 3, minVersion: '1.1.0',
      belowMinVersion: { devices: 1, students: 1 }, unknownVersion: 1, testStudents: 1,
      byPlatform: [{ platform: 'ios', devices: 2, students: 2 }, { platform: 'android', devices: 2, students: 2 }],
    });
    expect(d.byVersion.map((v: { appVersion: string | null; devices: number; students: number; platforms: object }) => [v.appVersion, v.devices, v.students, v.platforms])).toEqual([
      ['1.1.0', 2, 2, { ios: 1, android: 1 }],
      ['1.0.0', 1, 1, { android: 1 }],
      [null, 1, 1, { ios: 1 }],
    ]);
    expect(new Date(d.lastSeenAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it('summary with no devices', async () => {
    const { h } = await adminH();
    const d = (await req('GET', `${BASE}/devices/summary`, h)).json().data;
    expect(d).toMatchObject({ totalDevices: 0, totalStudents: 0, lastSeenAt: null, byVersion: [], belowMinVersion: { devices: 0, students: 0 } });
  });

  it('list: students with their devices, most recently seen first; tokens masked', async () => {
    const { ali, leyla, old } = await seed();
    const { h } = await adminH();
    const res = await req('GET', `${BASE}/devices`, h);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ total: 3, page: 1, totalPages: 1 });
    expect(body.data.map((r: { student: { id: string } }) => r.student.id)).toEqual([ali.id, leyla.id, old.id]);
    expect(body.data[0].student).toEqual({ id: ali.id, name: 'Ali Mammadov', email: 'ali@test.local', isActive: true, isTest: false });
    expect(body.data[0].devices).toHaveLength(2);
    expect(body.data[0].devices[0]).toMatchObject({ platform: 'ios', appVersion: '1.1.0', locale: 'ru', token: 'ExponentPushToken[…AAAAAA]' });
    expect(body.data[1].student.isTest).toBe(true);
    // the full push token never reaches the browser
    expect(res.body).not.toContain('ali-ios');
    expect(res.body).not.toContain('orphan');
  });

  it.each([
    ['search=ALI', 2], // name "Ali Mammadov" + e-mail of Leyla Aliyeva
    ['search=leyla%40test', 1],
    ['search=nobody', 0],
    ['platform=android', 2],
    ['appVersion=1.1.0', 2],
    ['appVersion=unknown', 1],
    ['platform=ios&appVersion=1.1.0', 1],
  ])('list filter %s → %i students', async (query, n) => {
    await seed();
    const { h } = await adminH();
    const res = await req('GET', `${BASE}/devices?${query}`, h);
    expect(res.statusCode).toBe(200);
    expect(res.json().total).toBe(n);
  });

  it('filtered rows only contain the matching devices', async () => {
    const { ali } = await seed();
    const { h } = await adminH();
    const rows = (await req('GET', `${BASE}/devices?platform=android&search=mammadov`, h)).json().data;
    expect(rows).toHaveLength(1);
    expect(rows[0].student.id).toBe(ali.id);
    expect(rows[0].devices.map((d: { platform: string }) => d.platform)).toEqual(['android']);
  });

  it('pagination', async () => {
    await seed();
    const { h } = await adminH();
    const p2 = (await req('GET', `${BASE}/devices?limit=2&page=2`, h)).json();
    expect(p2).toMatchObject({ total: 3, page: 2, limit: 2, totalPages: 2 });
    expect(p2.data).toHaveLength(1);
  });

  it.each([['platform=web', 'INVALID_PLATFORM'], ['appVersion=%3Cscript%3E', 'INVALID_APP_VERSION']])('400 %s → %s', async (query, code) => {
    const { h } = await adminH();
    const res = await req('GET', `${BASE}/devices?${query}`, h);
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe(code);
  });
});

// ---------------------------------------------------------------------------------------------

describe('POST /test-push', () => {
  it('pushes to every device of the student through notify(); a token Expo no longer knows is removed; audited', async () => {
    const st = await createStudent(app.prisma);
    await addDevice(st.id, 'ExponentPushToken[tp-live]', { locale: 'ru' });
    await addDevice(st.id, 'ExponentPushToken[tp-dead]', { platform: 'android' });
    push.errors.set('ExponentPushToken[tp-dead]', 'DeviceNotRegistered');
    const { admin, h } = await adminH();

    const res = await req('POST', `${BASE}/test-push`, h, { studentId: st.id, title: 'Salam', message: 'Test 1-2-3' });
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data).toMatchObject({ devices: 2, removed: 1 });

    // what Expo got
    expect(push.sent).toHaveLength(2);
    expect(push.to('ExponentPushToken[tp-live]')[0]).toMatchObject({
      title: 'Salam', body: 'Test 1-2-3', data: { notificationId: data.notificationId, type: 'SYSTEM', link: '/lms/student' },
    });
    // state: the student's bell, the remaining devices, the audit
    const n = await app.prisma.notification.findUnique({ where: { id: data.notificationId } });
    expect(n).toMatchObject({ userId: st.id, userType: 'student', type: 'SYSTEM', title: 'Salam', message: 'Test 1-2-3' });
    expect((await app.prisma.deviceToken.findMany({ where: { userId: st.id } })).map((d) => d.token)).toEqual(['ExponentPushToken[tp-live]']);
    const audit = await app.prisma.auditLog.findFirst({ where: { event: 'ADMIN_TEST_PUSH' } });
    expect(audit).toMatchObject({ userId: admin.id, userType: 'admin', email: admin.email });
    expect(audit?.metadata).toMatchObject({ studentId: st.id, studentEmail: st.email, notificationId: data.notificationId, devices: 2, removed: 1 });
  });

  it('default texts when title / message are empty', async () => {
    const st = await createStudent(app.prisma);
    await addDevice(st.id, 'ExponentPushToken[tp-default]');
    const { h } = await adminH();
    expect((await req('POST', `${BASE}/test-push`, h, { studentId: st.id, title: '  ' })).statusCode).toBe(200);
    expect(push.sent[0]).toMatchObject({ title: TEST_PUSH_DEFAULTS.title, body: TEST_PUSH_DEFAULTS.message });
  });

  it.each([
    ['no studentId', {}, 'INVALID_STUDENT_ID'],
    ['studentId is a number', { studentId: 42 }, 'INVALID_STUDENT_ID'],
    ['blank studentId', { studentId: '  ' }, 'INVALID_STUDENT_ID'],
    ['title of 121 characters', { studentId: 'x', title: 'a'.repeat(121) }, 'INVALID_TITLE'],
    ['title is a number', { studentId: 'x', title: 7 }, 'INVALID_TITLE'],
    ['message of 241 characters', { studentId: 'x', message: 'a'.repeat(241) }, 'INVALID_MESSAGE'],
  ])('400 %s → %s', async (_label, payload, code) => {
    const { h } = await adminH();
    const res = await req('POST', `${BASE}/test-push`, h, payload);
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe(code);
    expect(push.sent).toHaveLength(0);
  });

  it('404 unknown student; 409 deactivated student; 409 no devices — nothing is created or sent', async () => {
    const { h } = await adminH();
    const missing = await req('POST', `${BASE}/test-push`, h, { studentId: 'no-such-student' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().code).toBe('STUDENT_NOT_FOUND');

    const off = await createStudent(app.prisma, { isActive: false });
    await addDevice(off.id, 'ExponentPushToken[tp-off]');
    const inactive = await req('POST', `${BASE}/test-push`, h, { studentId: off.id });
    expect(inactive.statusCode).toBe(409);
    expect(inactive.json().code).toBe('STUDENT_INACTIVE');

    const bare = await createStudent(app.prisma);
    const none = await req('POST', `${BASE}/test-push`, h, { studentId: bare.id });
    expect(none.statusCode).toBe(409);
    expect(none.json().code).toBe('NO_DEVICES');

    expect(await app.prisma.notification.count()).toBe(0);
    expect(push.sent).toHaveLength(0);
  });

  it(`429 after ${TEST_PUSHES_PER_MINUTE} per minute per admin; another admin is not affected`, async () => {
    const st = await createStudent(app.prisma);
    await addDevice(st.id, 'ExponentPushToken[tp-limit]');
    const a = await adminH();
    const b = await adminH();
    for (let i = 0; i < TEST_PUSHES_PER_MINUTE; i++) {
      expect((await req('POST', `${BASE}/test-push`, a.h, { studentId: st.id })).statusCode).toBe(200);
    }
    expect((await req('POST', `${BASE}/test-push`, a.h, { studentId: st.id })).statusCode).toBe(429);
    expect((await req('POST', `${BASE}/test-push`, b.h, { studentId: st.id })).statusCode).toBe(200);
    expect(await app.prisma.notification.count({ where: { userId: st.id } })).toBe(TEST_PUSHES_PER_MINUTE + 1);
  });
});

// ---------------------------------------------------------------------------------------------

describe('account deletion requests', () => {
  const studentRequest = (id: string, reason?: string) =>
    req('POST', '/api/student/account/delete-request', bearer(app, id, 'student'), reason === undefined ? {} : { reason });

  it('a student request is listed (pending, reason, deactivated account); a repeated request is not duplicated', async () => {
    const st = await createStudent(app.prisma, { name: 'Nigar', email: 'nigar@test.local' });
    expect((await studentRequest(st.id, 'Kursu bitirdim')).statusCode).toBe(202);
    expect((await studentRequest(st.id, 'again')).statusCode).toBe(202);
    const { h } = await adminH();

    const res = await req('GET', `${BASE}/delete-requests`, h);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.counts).toEqual({ PENDING: 1, PROCESSED: 0 });
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({
      status: 'PENDING', reason: 'Kursu bitirdim', processedAt: null, processedBy: null, note: null,
      student: { id: st.id, name: 'Nigar', email: 'nigar@test.local', exists: true, isActive: false },
    });
    expect(await app.prisma.accountDeleteRequest.count()).toBe(1);
  });

  it('mark processed → the list shows it processed by the admin with the note; the account is not deleted; audited', async () => {
    const st = await createStudent(app.prisma);
    await studentRequest(st.id);
    const { admin, h } = await adminH();
    const [pending] = (await req('GET', `${BASE}/delete-requests?status=PENDING`, h)).json().data;

    const res = await req('POST', `${BASE}/delete-requests/${pending.id}/process`, h, { note: '  Data anonymised (school rules §4)  ' });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({
      id: pending.id, status: 'PROCESSED', note: 'Data anonymised (school rules §4)',
      processedBy: { id: admin.id, email: admin.email },
    });

    // state
    const list = (await req('GET', `${BASE}/delete-requests`, h)).json();
    expect(list.counts).toEqual({ PENDING: 0, PROCESSED: 1 });
    expect(list.data[0]).toMatchObject({ status: 'PROCESSED', note: 'Data anonymised (school rules §4)', processedBy: { id: admin.id } });
    expect(new Date(list.data[0].processedAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect((await req('GET', `${BASE}/delete-requests?status=PENDING`, h)).json().data).toHaveLength(0);
    const row = await app.prisma.accountDeleteRequest.findUnique({ where: { id: pending.id } });
    expect(row).toMatchObject({ processedById: admin.id, pendingStudentId: null });
    // nothing is deleted automatically: the student stays, deactivated
    expect(await app.prisma.student.findUnique({ where: { id: st.id } })).toMatchObject({ isActive: false });
    const audit = await app.prisma.auditLog.findFirst({ where: { event: 'ACCOUNT_DELETE_REQUEST_PROCESSED' } });
    expect(audit).toMatchObject({ userId: admin.id, userType: 'admin', email: admin.email });
    expect(audit?.metadata).toMatchObject({ requestId: pending.id, studentId: st.id, note: 'Data anonymised (school rules §4)' });
  });

  it('after processing, a new request of the student opens a new one', async () => {
    const st = await createStudent(app.prisma);
    await studentRequest(st.id, 'first');
    const { h } = await adminH();
    const [first] = (await req('GET', `${BASE}/delete-requests`, h)).json().data;
    await req('POST', `${BASE}/delete-requests/${first.id}/process`, h, { note: 'kept: unpaid invoices' });
    await app.prisma.student.update({ where: { id: st.id }, data: { isActive: true } }); // the admin reactivated it
    expect((await studentRequest(st.id, 'second')).statusCode).toBe(202);
    const list = (await req('GET', `${BASE}/delete-requests`, h)).json();
    expect(list.counts).toEqual({ PENDING: 1, PROCESSED: 1 });
    expect(list.data.map((r: { status: string; reason: string }) => [r.status, r.reason])).toEqual([['PENDING', 'second'], ['PROCESSED', 'first']]);
  });

  it('the request outlives a deleted account (exists: false)', async () => {
    const st = await createStudent(app.prisma, { email: 'gone@test.local' });
    await studentRequest(st.id);
    await app.prisma.student.delete({ where: { id: st.id } });
    const { h } = await adminH();
    const [row] = (await req('GET', `${BASE}/delete-requests`, h)).json().data;
    expect(row.student).toEqual({ id: st.id, name: st.name, email: 'gone@test.local', exists: false, isActive: false });
  });

  it.each([
    ['no note', {}], ['blank note', { note: '   ' }], ['note is a number', { note: 5 }], ['note of 1001 characters', { note: 'x'.repeat(1001) }],
  ])('400 INVALID_NOTE: %s (still pending)', async (_label, payload) => {
    const st = await createStudent(app.prisma);
    await studentRequest(st.id);
    const { h } = await adminH();
    const [pending] = (await req('GET', `${BASE}/delete-requests`, h)).json().data;
    const res = await req('POST', `${BASE}/delete-requests/${pending.id}/process`, h, payload);
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('INVALID_NOTE');
    expect((await app.prisma.accountDeleteRequest.findUnique({ where: { id: pending.id } }))?.status).toBe('PENDING');
  });

  it('404 unknown request; 409 already processed (the first note is kept)', async () => {
    const st = await createStudent(app.prisma);
    await studentRequest(st.id);
    const { h } = await adminH();
    expect((await req('POST', `${BASE}/delete-requests/nope/process`, h, { note: 'x' })).json()).toMatchObject({ code: 'NOT_FOUND' });
    const [pending] = (await req('GET', `${BASE}/delete-requests`, h)).json().data;
    expect((await req('POST', `${BASE}/delete-requests/${pending.id}/process`, h, { note: 'first' })).statusCode).toBe(200);
    const again = await req('POST', `${BASE}/delete-requests/${pending.id}/process`, h, { note: 'second' });
    expect(again.statusCode).toBe(409);
    expect(again.json().code).toBe('ALREADY_PROCESSED');
    expect((await app.prisma.accountDeleteRequest.findUnique({ where: { id: pending.id } }))?.note).toBe('first');
  });

  it('400 INVALID_STATUS for an unknown status filter', async () => {
    const { h } = await adminH();
    const res = await req('GET', `${BASE}/delete-requests?status=DONE`, h);
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('INVALID_STATUS');
  });

  it('migration backfill: requests that only exist in the audit log become pending requests', async () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const dir = path.resolve(here, '../prisma/migrations');
    const file = fs.readdirSync(dir).find((d) => d.endsWith('_account_delete_requests'))!;
    const sql = fs.readFileSync(path.join(dir, file, 'migration.sql'), 'utf8');
    const backfill = sql.slice(sql.indexOf('INSERT INTO "account_delete_requests"'));

    const asked = await createStudent(app.prisma, { isActive: false });
    const reactivated = await createStudent(app.prisma, { isActive: true });
    const t0 = new Date('2026-11-20T10:00:00Z');
    await app.prisma.auditLog.createMany({
      data: [
        { event: 'ACCOUNT_DELETE_REQUESTED', userId: asked.id, userType: 'student', email: asked.email, metadata: { reason: ' first ' }, createdAt: t0 },
        { event: 'ACCOUNT_DELETE_REQUESTED', userId: asked.id, userType: 'student', email: asked.email, metadata: { reason: 'second' }, createdAt: new Date(t0.getTime() + 60_000) },
        { event: 'ACCOUNT_DELETE_REQUESTED', userId: reactivated.id, userType: 'student', email: reactivated.email, metadata: { reason: null } },
        { event: 'ACCOUNT_DELETE_REQUESTED', userId: 'deleted-student', userType: 'student', email: 'x@test.local', metadata: {} },
      ],
    });
    await app.prisma.$executeRawUnsafe(backfill);
    const rows = await app.prisma.accountDeleteRequest.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ studentId: asked.id, email: asked.email, reason: 'first', status: 'PENDING', pendingStudentId: asked.id, createdAt: t0 });
  });
});
