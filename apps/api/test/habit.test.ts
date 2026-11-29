import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  App, buildTestApp, resetDb, createStudent, createCourse, enroll, bearer, openLessonsForDefaultGroup, MOBILE,
} from './helpers';
import { recordStudy, habitView, updateHabit, localDate, addDays, parseHabitPatch } from '../src/utils/habit.js';

// M1-09: daily goal + streak (server-side), celebration after a lesson.

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); });

// Baku = UTC+4 (no DST). "Day N, hh:mm Baku" → Date.
const BASE = '2026-11-02';
const baku = (dayOffset: number, hh: number, mm = 0) =>
  new Date(Date.UTC(2026, 10, 2 + dayOffset, hh - 4, mm));
const TEN_MIN = 600;

async function student(xpTotal = 0) {
  const st = await createStudent(app.prisma, { xpTotal });
  return st.id;
}
/** Creates the habit "yesterday" of day 0 so day 0 is the first counted day. */
async function startHabit(id: string) {
  await habitView(app.prisma, id, baku(0, 8));
}
const meetGoal = (id: string, at: Date) => recordStudy(app.prisma, id, { seconds: TEN_MIN }, at);

describe('daily goal', () => {
  it('10 minutes (default): 9 min → not met, 10 min → met; minutes come from credited seconds', async () => {
    const id = await student();
    await startHabit(id);
    const r1 = await recordStudy(app.prisma, id, { seconds: 9 * 60 }, baku(0, 10));
    expect(r1.goalMet).toBe(false);
    const r2 = await recordStudy(app.prisma, id, { seconds: 60 }, baku(0, 10, 5));
    expect(r2).toMatchObject({ goalMet: true, justMet: true });
    const v = await habitView(app.prisma, id, baku(0, 12));
    expect(v.today).toMatchObject({ date: BASE, minutes: 10, goalMet: true });
    expect(v.streak).toBe(1);
  });

  it('lessons goal: one completed lesson', async () => {
    const id = await student();
    await startHabit(id);
    await updateHabit(app.prisma, id, { dailyGoal: { type: 'lessons', value: 1 } }, baku(0, 9));
    await recordStudy(app.prisma, id, { seconds: 3600 }, baku(0, 10));
    expect((await habitView(app.prisma, id, baku(0, 11))).today.goalMet).toBe(false);
    await recordStudy(app.prisma, id, { lessons: 1 }, baku(0, 11));
    expect((await habitView(app.prisma, id, baku(0, 12))).today.goalMet).toBe(true);
  });

  it('lowering the goal after studying counts today at once', async () => {
    const id = await student();
    await startHabit(id);
    await recordStudy(app.prisma, id, { seconds: 6 * 60 }, baku(0, 10));
    const v = await updateHabit(app.prisma, id, { dailyGoal: { type: 'minutes', value: 5 } }, baku(0, 11));
    expect(v.today.goalMet).toBe(true);
    expect(v.streak).toBe(1);
  });
});

describe('streak', () => {
  it('consecutive goal days count; a missed day without freezes resets', async () => {
    const id = await student();
    await startHabit(id);
    for (const d of [0, 1, 2]) await meetGoal(id, baku(d, 18));
    let v = await habitView(app.prisma, id, baku(2, 20));
    expect(v.streak).toBe(3);
    // day 3 not met yet: the streak shows the days up to yesterday
    v = await habitView(app.prisma, id, baku(3, 9));
    expect(v.streak).toBe(2 + 1);
    // day 3 missed, day 4 → reset
    v = await habitView(app.prisma, id, baku(4, 9));
    expect(v.streak).toBe(0);
    expect(v.bestStreak).toBe(3);
    expect(v.last7.find((d) => d.date === addDays(BASE, 3))).toEqual({ date: addDays(BASE, 3), goalMet: false, frozen: false });
  });

  it('midnight boundary: 23:59 counts for the day, 00:00:30 for the next', async () => {
    const id = await student();
    await startHabit(id);
    const late = await meetGoal(id, baku(0, 23, 59));
    expect(late.date).toBe(BASE);
    const early = await meetGoal(id, new Date(baku(1, 0).getTime() + 30_000));
    expect(early.date).toBe(addDays(BASE, 1));
    const v = await habitView(app.prisma, id, baku(1, 1));
    expect(v.streak).toBe(2);
    expect(v.last7.slice(-2).map((d) => d.goalMet)).toEqual([true, true]);
  });

  it('a freeze covers a missed day (and is used up); the second miss resets', async () => {
    const id = await student();
    await startHabit(id);
    await app.prisma.studentHabit.update({ where: { studentId: id }, data: { freezes: 1 } });
    await meetGoal(id, baku(0, 18));
    // day 1 missed
    let v = await habitView(app.prisma, id, baku(2, 9));
    expect(v.freezes).toBe(0);
    expect(v.streak).toBe(1);
    expect(v.last7.find((d) => d.date === addDays(BASE, 1))).toMatchObject({ goalMet: false, frozen: true });
    await meetGoal(id, baku(2, 18));
    expect((await habitView(app.prisma, id, baku(2, 19))).streak).toBe(2);
    // day 3 missed, no freeze left
    v = await habitView(app.prisma, id, baku(4, 9));
    expect(v.streak).toBe(0);
  });

  it('freezes: +1 per 200 XP earned after the start, at most 2, XP above the cap is not banked', async () => {
    const id = await student(1000);
    await startHabit(id);
    expect((await habitView(app.prisma, id, baku(0, 9))).freezes).toBe(0); // earlier XP does not count
    await app.prisma.student.update({ where: { id }, data: { xpTotal: 1250 } });
    expect((await habitView(app.prisma, id, baku(0, 10))).freezes).toBe(1);
    await app.prisma.student.update({ where: { id }, data: { xpTotal: 1900 } });
    expect((await habitView(app.prisma, id, baku(0, 11))).freezes).toBe(2);
    await app.prisma.student.update({ where: { id }, data: { xpTotal: 2000 } });
    expect((await habitView(app.prisma, id, baku(0, 12))).freezes).toBe(2);
    const h = await app.prisma.studentHabit.findUnique({ where: { studentId: id } });
    expect(h?.freezeXpBase).toBe(2000); // the 200 XP earned while full were not banked
  });

  it('vacation: missed days neither reset nor use freezes; after it the rules apply again', async () => {
    const id = await student();
    await startHabit(id);
    await app.prisma.studentHabit.update({ where: { studentId: id }, data: { freezes: 1 } });
    await meetGoal(id, baku(0, 18));
    await updateHabit(app.prisma, id, { vacationUntil: addDays(BASE, 3) }, baku(0, 19));
    // days 1..3 missed during vacation
    let v = await habitView(app.prisma, id, baku(4, 9));
    expect(v).toMatchObject({ streak: 1, freezes: 1, vacationUntil: addDays(BASE, 3) });
    // day 4 missed after vacation → freeze, day 5 missed → reset
    v = await habitView(app.prisma, id, baku(6, 9));
    expect(v.streak).toBe(0);
    expect(v.freezes).toBe(0);
  });

  it('timezone change westward: no day counted twice, no streak lost', async () => {
    const id = await student();
    await startHabit(id);
    await meetGoal(id, baku(0, 18));
    await meetGoal(id, baku(1, 2)); // day 1, 02:00 Baku = day 0, 17:00 in New York
    expect((await habitView(app.prisma, id, baku(1, 3))).streak).toBe(2);

    const v = await updateHabit(app.prisma, id, { timezone: 'America/New_York' }, baku(1, 3));
    expect(v.timezone).toBe('America/New_York');
    expect(v.today.date).toBe(BASE); // still day 0 in New York
    expect(v.streak).toBe(2);

    // more study the same New York evening goes to day 0 (already settled) — nothing doubles
    await meetGoal(id, baku(1, 4));
    expect((await habitView(app.prisma, id, baku(1, 5))).streak).toBe(2);

    // New York reaches day 2 without study on its day 1 → day 1 (Baku) still counts
    const ny = (dayOffset: number, hh: number) => new Date(Date.UTC(2026, 10, 2 + dayOffset, hh + 5));
    expect(localDate(ny(2, 9), 'America/New_York')).toBe(addDays(BASE, 2));
    expect((await habitView(app.prisma, id, ny(2, 9))).streak).toBe(2);
  });

  it('timezone change eastward: the skipped hours do not break the streak', async () => {
    const id = await student();
    await updateHabit(app.prisma, id, { timezone: 'America/New_York' }, new Date(Date.UTC(2026, 10, 2, 13)));
    const ny = (dayOffset: number, hh: number) => new Date(Date.UTC(2026, 10, 2 + dayOffset, hh + 5));
    await meetGoal(id, ny(0, 20));
    // day 0, 22:00 New York = day 1, 07:00 Baku
    const v = await updateHabit(app.prisma, id, { timezone: 'Asia/Baku' }, ny(0, 22));
    expect(v.today.date).toBe(addDays(BASE, 1));
    expect(v.streak).toBe(1);
    await meetGoal(id, baku(1, 18));
    expect((await habitView(app.prisma, id, baku(1, 19))).streak).toBe(2);
  });
});

describe('PUT /api/student/habit validation', () => {
  const today = '2026-11-30';
  it.each([
    [{ dailyGoal: { type: 'minutes', value: 15 } }, 'INVALID_DAILY_GOAL'],
    [{ dailyGoal: { type: 'lessons', value: 2 } }, 'INVALID_DAILY_GOAL'],
    [{ dailyGoal: { type: 'xp', value: 10 } }, 'INVALID_DAILY_GOAL'],
    [{ dailyGoal: null }, 'INVALID_DAILY_GOAL'],
    [{ timezone: 'Mars/Olympus' }, 'INVALID_TIMEZONE'],
    [{ timezone: 5 }, 'INVALID_TIMEZONE'],
    [{ preferredHour: 24 }, 'INVALID_PREFERRED_HOUR'],
    [{ preferredHour: 7.5 }, 'INVALID_PREFERRED_HOUR'],
    [{ remindersEnabled: 'yes' }, 'INVALID_REMINDERS_ENABLED'],
    [{ vacationUntil: '2026-11-29' }, 'INVALID_VACATION_UNTIL'],
    [{ vacationUntil: '2026-02-30' }, 'INVALID_VACATION_UNTIL'],
    [{ vacationUntil: '2027-03-01' }, 'INVALID_VACATION_UNTIL'],
  ])('%j → %s', (body, code) => {
    expect(parseHabitPatch(body, today)).toEqual({ error: code });
  });

  it('accepts the documented values', () => {
    expect(parseHabitPatch({
      dailyGoal: { type: 'minutes', value: 20 }, timezone: 'Europe/Moscow', remindersEnabled: false, preferredHour: 0, vacationUntil: '2026-12-05',
    }, today)).toEqual({ patch: {
      dailyGoal: { type: 'minutes', value: 20 }, timezone: 'Europe/Moscow', remindersEnabled: false, preferredHour: 0, vacationUntil: '2026-12-05',
    } });
    expect(parseHabitPatch({ preferredHour: null, vacationUntil: null }, today)).toEqual({ patch: { preferredHour: null, vacationUntil: null } });
  });
});

describe('HTTP: GET/PUT /api/student/habit', () => {
  it('GET: defaults for a new student', async () => {
    const id = await student();
    const res = await app.inject({ method: 'GET', url: '/api/student/habit', headers: { ...MOBILE, ...bearer(app, id, 'student') } });
    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(d).toMatchObject({
      dailyGoal: { type: 'minutes', value: 10 }, timezone: 'Asia/Baku', streak: 0, bestStreak: 0, freezes: 0,
      vacationUntil: null, remindersEnabled: true, preferredHour: null, reminderHour: 19,
      today: { date: localDate(new Date(), 'Asia/Baku'), minutes: 0, lessonsCompleted: 0, goalMet: false },
    });
    expect(d.last7).toHaveLength(7);
  });

  it('PUT → 200 and GET confirms', async () => {
    const id = await student();
    const h = { ...MOBILE, ...bearer(app, id, 'student') };
    const put = await app.inject({
      method: 'PUT', url: '/api/student/habit', headers: h,
      payload: { dailyGoal: { type: 'lessons', value: 1 }, timezone: 'Europe/Istanbul', remindersEnabled: false, preferredHour: 8 },
    });
    expect(put.statusCode).toBe(200);
    const get = (await app.inject({ method: 'GET', url: '/api/student/habit', headers: h })).json().data;
    expect(get).toMatchObject({ dailyGoal: { type: 'lessons', value: 1 }, timezone: 'Europe/Istanbul', remindersEnabled: false, preferredHour: 8, reminderHour: 8 });
  });

  it('PUT 400 with the error code (state unchanged), 401 / 403', async () => {
    const id = await student();
    const h = bearer(app, id, 'student');
    const bad = await app.inject({ method: 'PUT', url: '/api/student/habit', headers: h, payload: { timezone: 'Nowhere/City', preferredHour: 9 } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().code).toBe('INVALID_TIMEZONE');
    const get = (await app.inject({ method: 'GET', url: '/api/student/habit', headers: h })).json().data;
    expect(get).toMatchObject({ timezone: 'Asia/Baku', preferredHour: null });
    expect((await app.inject({ method: 'GET', url: '/api/student/habit' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/student/habit', headers: bearer(app, 'x', 'teacher') })).statusCode).toBe(403);
  });

  it('activity ping minutes count (dashboard does not)', async () => {
    const id = await student();
    const h = bearer(app, id, 'student');
    await app.inject({ method: 'POST', url: '/api/student/activity/ping', headers: h, payload: { activeSeconds: 60, section: 'dashboard' } });
    let d = (await app.inject({ method: 'GET', url: '/api/student/habit', headers: h })).json().data;
    expect(d.today.minutes).toBe(0);
    await app.prisma.studentActivity.updateMany({ where: { studentId: id }, data: { lastPingAt: new Date(Date.now() - 120_000) } });
    const ping = await app.inject({ method: 'POST', url: '/api/student/activity/ping', headers: h, payload: { activeSeconds: 60, section: 'lesson' } });
    expect(ping.json().data.credited.active).toBe(60);
    d = (await app.inject({ method: 'GET', url: '/api/student/habit', headers: h })).json().data;
    expect(d.today.minutes).toBe(1);
  });
});

describe('celebration on lesson completion', () => {
  it('first completion → celebration { xpAwarded, totalXp, streak, goalMet, lessonNumber }; repeat → none', async () => {
    const id = await student();
    const { course, lessons } = await createCourse(app.prisma, { lessons: 2 });
    await enroll(app.prisma, id, course.id);
    await openLessonsForDefaultGroup(app.prisma, course.id, [lessons[0].id, lessons[1].id]);
    const h = { ...MOBILE, ...bearer(app, id, 'student') };
    await app.inject({ method: 'PUT', url: '/api/student/habit', headers: h, payload: { dailyGoal: { type: 'lessons', value: 1 } } });

    const url = `/api/student/courses/${course.id}/lessons/${lessons[1].id}/progress`;
    const res = await app.inject({ method: 'POST', url, headers: h, payload: { status: 'COMPLETED' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.celebration).toEqual({ xpAwarded: 10, totalXp: 10, streak: 1, goalMet: true, lessonNumber: '2' });
    const habit = (await app.inject({ method: 'GET', url: '/api/student/habit', headers: h })).json().data;
    expect(habit.today).toMatchObject({ lessonsCompleted: 1, goalMet: true });
    expect(habit.streak).toBe(1);

    const again = await app.inject({ method: 'POST', url, headers: h, payload: { status: 'COMPLETED' } });
    expect(again.json().data.celebration).toBeUndefined();
    expect((await app.inject({ method: 'GET', url: '/api/student/habit', headers: h })).json().data.today.lessonsCompleted).toBe(1);

    const inProgress = await app.inject({ method: 'POST', url: `/api/student/courses/${course.id}/lessons/${lessons[0].id}/progress`, headers: h, payload: { status: 'IN_PROGRESS' } });
    expect(inProgress.json().data.celebration).toBeUndefined();
  });
});

describe('Review-5: freezes protect an existing streak only', () => {
  it('streak 0: missed days do not spend freezes', async () => {
    const id = await student();
    await startHabit(id);
    await app.prisma.studentHabit.update({ where: { studentId: id }, data: { freezes: 2 } });
    const v = await habitView(app.prisma, id, baku(4, 9)); // days 0..3 missed, no streak yet
    expect(v).toMatchObject({ streak: 0, freezes: 2 });
    expect(v.last7.some((d) => d.frozen)).toBe(false);
  });

  it('streak > 0: a freeze is spent; after the streak is lost new freezes are kept', async () => {
    const id = await student();
    await startHabit(id);
    await app.prisma.studentHabit.update({ where: { studentId: id }, data: { freezes: 1 } });
    await meetGoal(id, baku(0, 18));
    let v = await habitView(app.prisma, id, baku(3, 9)); // day 1 frozen, day 2 reset
    expect(v).toMatchObject({ streak: 0, freezes: 0 });
    await app.prisma.studentHabit.update({ where: { studentId: id }, data: { freezes: 2 } });
    v = await habitView(app.prisma, id, baku(6, 9)); // days 3..5 missed with streak 0
    expect(v).toMatchObject({ streak: 0, freezes: 2 });
  });
});
