import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  App, buildTestApp, resetDb, createStudent, createTeacher, createCourse, enroll, bearer,
} from './helpers';
import { installFakePush, flushPushes, FakePush } from './push-fake';
import { notify, checkReceipts, pushText, resetPushPreviewCache } from '../src/utils/notify.js';

// M1-05: utils/notify.ts — Notification rows + Expo push (batched, localized, dead tokens dropped).

let app: App;
let push: FakePush;
beforeAll(async () => { app = await buildTestApp(); push = installFakePush(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); push.reset(); resetPushPreviewCache(); });

async function enablePreviews() {
  await app.prisma.siteSetting.create({ data: { key: 'app.config', value: JSON.stringify({ features: { pushPreviews: true } }) } });
  resetPushPreviewCache();
}

async function device(userId: string, token: string, locale = 'az') {
  return app.prisma.deviceToken.create({ data: { userId, userType: 'student', token, platform: 'ios', locale } });
}

describe('notify()', () => {
  it('no devices: creates the Notification rows, no push', async () => {
    const a = await createStudent(app.prisma);
    const b = await createStudent(app.prisma);
    const ids = await notify(app.prisma, {
      recipients: [{ userId: a.id, userType: 'student' }, { userId: b.id, userType: 'student' }],
      type: 'NEW_ASSIGNMENT', title: 'New Assignment', message: 'msg', link: '/lms/student',
    });
    await flushPushes();
    expect(ids).toHaveLength(2);
    const rows = await app.prisma.notification.findMany({ orderBy: { userId: 'asc' } });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ type: 'NEW_ASSIGNMENT', title: 'New Assignment', message: 'msg', link: '/lms/student', isRead: false });
    expect(push.calls).toBe(0);
  });

  it('pushes to every device in one batch, localized by device locale, with { notificationId, type, link }', async () => {
    const a = await createStudent(app.prisma);
    const b = await createStudent(app.prisma);
    await device(a.id, 'ExponentPushToken[a-ru]', 'ru');
    await device(a.id, 'ExponentPushToken[a-en]', 'en');
    await device(b.id, 'ExponentPushToken[b-az]', 'az');
    await enablePreviews();
    const ids = await notify(app.prisma, {
      recipients: [{ userId: a.id, userType: 'student' }, { userId: b.id, userType: 'student', link: '/custom' }],
      type: 'ASSIGNMENT_GRADED', title: 'Assignment Graded', message: 'graded', link: '/lms/student/x',
      push: { key: 'ASSIGNMENT_GRADED', params: { title: 'Essay', grade: 9, maxScore: 10 } },
    });
    await flushPushes();
    expect(push.calls).toBe(1);
    expect(push.sent).toHaveLength(3);
    const ru = push.to('ExponentPushToken[a-ru]')[0];
    expect(ru).toMatchObject({ title: 'Задание проверено', body: '«Essay»: 9/10', sound: 'default' });
    expect(ru.data).toEqual({ notificationId: ids[0], type: 'ASSIGNMENT_GRADED', link: '/lms/student/x' });
    expect(push.to('ExponentPushToken[a-en]')[0].title).toBe('Assignment graded');
    const az = push.to('ExponentPushToken[b-az]')[0];
    expect(az.title).toBe('Tapşırıq qiymətləndirildi');
    expect(az.data).toEqual({ notificationId: ids[1], type: 'ASSIGNMENT_GRADED', link: '/custom' });
  });

  it('localized params ({ az, ru, en }) are picked per device', () => {
    const t = pushText({ title: 'x', message: 'y', push: { key: 'LESSON_OPENED', params: { lesson: { az: 'Dərs 1', ru: 'Урок 1', en: 'Lesson 1' } } } }, 'ru');
    expect(t).toEqual({ title: 'Открыт новый урок', body: 'Урок 1' });
  });

  it('without a push key the push repeats title/message', () => {
    expect(pushText({ title: 'T', message: 'M' }, 'en')).toEqual({ title: 'T', body: 'M' });
  });

  it('push: false → rows only', async () => {
    const a = await createStudent(app.prisma);
    await device(a.id, 'ExponentPushToken[a]');
    await notify(app.prisma, { recipients: [{ userId: a.id, userType: 'student' }], type: 'SYSTEM', title: 't', message: 'm', push: false });
    await flushPushes();
    expect(push.calls).toBe(0);
    expect(await app.prisma.notification.count()).toBe(1);
  });

  it('DeviceNotRegistered in a ticket deletes that token only', async () => {
    const a = await createStudent(app.prisma);
    await device(a.id, 'ExponentPushToken[dead]');
    await device(a.id, 'ExponentPushToken[alive]');
    push.errors.set('ExponentPushToken[dead]', 'DeviceNotRegistered');
    await notify(app.prisma, { recipients: [{ userId: a.id, userType: 'student' }], type: 'SYSTEM', title: 't', message: 'm' });
    await flushPushes();
    const left = await app.prisma.deviceToken.findMany();
    expect(left.map((d) => d.token)).toEqual(['ExponentPushToken[alive]']);
  });

  it('DeviceNotRegistered in a receipt deletes the token', async () => {
    const a = await createStudent(app.prisma);
    await device(a.id, 'ExponentPushToken[later-dead]');
    push.receiptErrors.set('ExponentPushToken[later-dead]', 'DeviceNotRegistered');
    const removed = await checkReceipts(app.prisma, new Map([['r-1-0-ExponentPushToken[later-dead]', 'ExponentPushToken[later-dead]']]));
    expect(removed).toBe(1);
    expect(await app.prisma.deviceToken.count()).toBe(0);
  });

  it('a failing push service never throws into the caller', async () => {
    const a = await createStudent(app.prisma);
    await device(a.id, 'ExponentPushToken[a]');
    push.fail = true;
    await expect(notify(app.prisma, { recipients: [{ userId: a.id, userType: 'student' }], type: 'SYSTEM', title: 't', message: 'm' })).resolves.toHaveLength(1);
    await flushPushes();
    expect(await app.prisma.notification.count()).toBe(1);
    expect(await app.prisma.deviceToken.count()).toBe(1);
  });

  it('empty recipients → nothing', async () => {
    expect(await notify(app.prisma, { recipients: [], type: 'SYSTEM', title: 't', message: 'm' })).toEqual([]);
  });
});

describe('migrated call sites', () => {
  it('teacher grades an assignment → Notification for the student (same texts) + push to the device', async () => {
    const teacher = await createTeacher(app.prisma);
    const st = await createStudent(app.prisma);
    const { course } = await createCourse(app.prisma, { teacherId: teacher.id });
    await enroll(app.prisma, st.id, course.id);
    await device(st.id, 'ExponentPushToken[st]', 'en');
    const a = await app.prisma.assignment.create({ data: { courseId: course.id, teacherId: teacher.id, title: 'Essay', maxScore: 10 } });
    const sub = await app.prisma.assignmentSubmission.create({ data: { assignmentId: a.id, studentId: st.id, status: 'SUBMITTED', submittedAt: new Date(), text: 'hi' } });

    const res = await app.inject({
      method: 'PUT', url: `/api/assignments/submissions/${sub.id}/grade`, headers: bearer(app, teacher.id, 'teacher'),
      payload: { grade: 8, feedback: 'ok' },
    });
    expect(res.statusCode).toBe(200);
    await flushPushes();
    const n = await app.prisma.notification.findFirst({ where: { userId: st.id } });
    expect(n).toMatchObject({
      type: 'ASSIGNMENT_GRADED', title: 'Assignment Graded',
      message: 'Your submission for "Essay" has been graded: 8/10',
      link: `/lms/student/courses/${course.id}/assignments?assignment=${a.id}`,
    });
    const m = push.to('ExponentPushToken[st]');
    expect(m).toHaveLength(1);
    // default: no grade in the push text (app.config features.pushPreviews is off)
    expect(m[0]).toMatchObject({ title: 'Assignment graded', body: 'See the result in the app' });
    expect(m[0].body).not.toContain('8/10');
    expect(m[0].data).toMatchObject({ notificationId: n!.id, type: 'ASSIGNMENT_GRADED', link: n!.link });
  });

  it('returned for revision → ASSIGNMENT_GRADED with the «returned» push', async () => {
    const teacher = await createTeacher(app.prisma);
    const st = await createStudent(app.prisma);
    const { course } = await createCourse(app.prisma, { teacherId: teacher.id });
    await enroll(app.prisma, st.id, course.id);
    await device(st.id, 'ExponentPushToken[st]', 'ru');
    const a = await app.prisma.assignment.create({ data: { courseId: course.id, teacherId: teacher.id, title: 'Essay' } });
    const sub = await app.prisma.assignmentSubmission.create({ data: { assignmentId: a.id, studentId: st.id, status: 'SUBMITTED' } });
    const res = await app.inject({
      method: 'PUT', url: `/api/assignments/submissions/${sub.id}/grade`, headers: bearer(app, teacher.id, 'teacher'),
      payload: { status: 'RETURNED', feedback: 'fix it' },
    });
    expect(res.statusCode).toBe(200);
    await flushPushes();
    expect((await app.prisma.notification.findFirst({ where: { userId: st.id } }))?.title).toBe('Assignment Returned');
    expect(push.to('ExponentPushToken[st]')[0].title).toBe('Задание вернули на доработку');
  });

  it('new message → NEW_MESSAGE to the other participant with the LMS messages link', async () => {
    const teacher = await createTeacher(app.prisma);
    const st = await createStudent(app.prisma);
    await device(st.id, 'ExponentPushToken[st]', 'az');
    const conv = await app.prisma.conversation.create({
      data: { participants: { create: [{ userId: teacher.id, userType: 'teacher' }, { userId: st.id, userType: 'student' }] } },
    });
    const res = await app.inject({
      method: 'POST', url: `/api/messages/${conv.id}/messages`, headers: bearer(app, teacher.id, 'teacher'), payload: { text: 'Salam!' },
    });
    expect(res.statusCode).toBe(201);
    await flushPushes();
    const n = await app.prisma.notification.findFirst({ where: { userId: st.id } });
    expect(n).toMatchObject({ type: 'NEW_MESSAGE', link: '/lms/student/messages' });
    // default: generic text, the message itself is not shown on the lock screen
    expect(push.to('ExponentPushToken[st]')[0]).toMatchObject({ title: 'Yeni mesaj', body: 'Oxumaq üçün tətbiqi açın' });
  });

  it('with features.pushPreviews the message text is shown', async () => {
    await enablePreviews();
    const teacher = await createTeacher(app.prisma);
    const st = await createStudent(app.prisma);
    await device(st.id, 'ExponentPushToken[st]', 'az');
    const conv = await app.prisma.conversation.create({
      data: { participants: { create: [{ userId: teacher.id, userType: 'teacher' }, { userId: st.id, userType: 'student' }] } },
    });
    await app.inject({ method: 'POST', url: `/api/messages/${conv.id}/messages`, headers: bearer(app, teacher.id, 'teacher'), payload: { text: 'Salam!' } });
    await flushPushes();
    expect(push.to('ExponentPushToken[st]')[0]).toMatchObject({ title: 'Müəllim', body: 'Salam!' });
  });

  it('an empty translation falls back to az', () => {
    const t = pushText({ title: 'x', message: 'y', push: { key: 'LESSON_OPENED', params: { lesson: { az: 'Dərs 1', ru: '', en: '' } } } }, 'ru');
    expect(t.body).toBe('Dərs 1');
  });
});

describe('Review-10: Expo access token in production', () => {
  it('production without EXPO_ACCESS_TOKEN: pushes are skipped (no crash, rows still created); with it → configured', async () => {
    const { expoPushConfigured, setPushTransport } = await import('../src/utils/notify.js');
    const env = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      delete process.env.EXPO_ACCESS_TOKEN;
      expect(expoPushConfigured()).toBe(false);
      setPushTransport(null); // the real Expo transport: must not reach the network
      const a = await createStudent(app.prisma);
      await device(a.id, 'ExponentPushToken[prod]');
      await expect(notify(app.prisma, { recipients: [{ userId: a.id, userType: 'student' }], type: 'SYSTEM', title: 't', message: 'm' })).resolves.toHaveLength(1);
      await flushPushes();
      expect(await app.prisma.deviceToken.count()).toBe(1);
      process.env.EXPO_ACCESS_TOKEN = 'x';
      expect(expoPushConfigured()).toBe(true);
    } finally {
      process.env.NODE_ENV = env;
      delete process.env.EXPO_ACCESS_TOKEN;
      push = installFakePush();
    }
  });
});
