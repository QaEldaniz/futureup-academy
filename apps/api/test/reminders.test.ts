import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, buildTestApp, resetDb, createStudent } from './helpers';
import { installFakePush, flushPushes, FakePush } from './push-fake';
import { runStreakReminderJob, habitView, recordStudy, updateHabit } from '../src/utils/habit.js';

// M1-10: smart daily-goal reminders (job every 15 min).

let app: App;
let push: FakePush;
beforeAll(async () => { app = await buildTestApp(); push = installFakePush(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); push.reset(); });

const baku = (dayOffset: number, hh: number, mm = 0) => new Date(Date.UTC(2026, 10, 2 + dayOffset, hh - 4, mm));
const TOKEN = 'ExponentPushToken[rem]';

async function setup(opts: { device?: boolean; preferredHour?: number | null } = {}) {
  const st = await createStudent(app.prisma);
  await habitView(app.prisma, st.id, baku(0, 7));
  if (opts.preferredHour !== null) await updateHabit(app.prisma, st.id, { preferredHour: opts.preferredHour ?? 19 }, baku(0, 7));
  if (opts.device !== false) {
    await app.prisma.deviceToken.create({ data: { userId: st.id, userType: 'student', token: TOKEN, platform: 'ios', locale: 'en' } });
  }
  return st.id;
}
const reminders = (userId: string) => app.prisma.notification.findMany({ where: { userId, type: 'SYSTEM' } });

describe('runStreakReminderJob', () => {
  it('at the preferred hour, goal not met → one reminder; later ticks the same day → none; next day → again', async () => {
    const id = await setup();
    expect(await runStreakReminderJob(app.prisma, baku(0, 18, 45))).toBe(0);
    expect(await runStreakReminderJob(app.prisma, baku(0, 19, 0))).toBe(1);
    await flushPushes();
    expect(await runStreakReminderJob(app.prisma, baku(0, 19, 15))).toBe(0);
    expect(await runStreakReminderJob(app.prisma, baku(0, 19, 30))).toBe(0);
    const [n] = await reminders(id);
    expect(n).toMatchObject({ title: 'Daily goal reminder', link: '/lms/student' });
    expect(push.to(TOKEN)).toHaveLength(1);
    expect(push.to(TOKEN)[0]).toMatchObject({ title: 'Today’s goal' });
    expect(await runStreakReminderJob(app.prisma, baku(1, 19, 5))).toBe(1);
    expect(await reminders(id)).toHaveLength(2);
  });

  it('mentions the streak when there is one', async () => {
    const id = await setup();
    await recordStudy(app.prisma, id, { seconds: 600 }, baku(0, 10));
    expect(await runStreakReminderJob(app.prisma, baku(1, 19))).toBe(1);
    await flushPushes();
    expect(push.to(TOKEN)[0].body).toContain('🔥 1');
  });

  it('goal already met today → no reminder', async () => {
    const id = await setup();
    await recordStudy(app.prisma, id, { seconds: 600 }, baku(0, 12));
    expect(await runStreakReminderJob(app.prisma, baku(0, 19))).toBe(0);
    expect(await reminders(id)).toHaveLength(0);
  });

  it('reminders off, vacation, or no app installed → nothing', async () => {
    const off = await setup({ device: false });
    const vac = await setup({ device: false });
    for (const [userId, token] of [[off, 'ExponentPushToken[off]'], [vac, 'ExponentPushToken[vac]']]) {
      await app.prisma.deviceToken.create({ data: { userId, userType: 'student', token, platform: 'ios' } });
    }
    await updateHabit(app.prisma, off, { remindersEnabled: false }, baku(0, 8));
    await updateHabit(app.prisma, vac, { vacationUntil: '2026-11-03' }, baku(0, 8));
    const noApp = await setup({ device: false });
    expect(await runStreakReminderJob(app.prisma, baku(0, 19))).toBe(0);
    expect(await app.prisma.notification.count({ where: { userId: { in: [off, vac, noApp] } } })).toBe(0);
  });

  it('without a preferred hour: the usual study hour, else 19:00', async () => {
    const id = await setup({ preferredHour: null });
    expect((await habitView(app.prisma, id, baku(0, 9))).reminderHour).toBe(19);
    await recordStudy(app.prisma, id, { seconds: 60 }, baku(0, 8, 10));
    await recordStudy(app.prisma, id, { seconds: 60 }, baku(1, 8, 20));
    expect((await habitView(app.prisma, id, baku(2, 7))).reminderHour).toBe(8);
    expect(await runStreakReminderJob(app.prisma, baku(2, 8, 0))).toBe(1);
  });

  it("uses the student's timezone", async () => {
    const id = await setup();
    await updateHabit(app.prisma, id, { timezone: 'Europe/London' }, baku(0, 8));
    // 19:00 Baku = 15:00 London → not yet; 19:00 London = 23:00 Baku → yes
    expect(await runStreakReminderJob(app.prisma, baku(0, 19))).toBe(0);
    expect(await runStreakReminderJob(app.prisma, baku(0, 23))).toBe(1);
  });

  it('parallel runs (restart / two processes) send one reminder', async () => {
    const id = await setup();
    const [a, b] = await Promise.all([runStreakReminderJob(app.prisma, baku(0, 19)), runStreakReminderJob(app.prisma, baku(0, 19))]);
    expect(a + b).toBe(1);
    expect(await reminders(id)).toHaveLength(1);
  });
});
