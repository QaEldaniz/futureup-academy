import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, buildTestApp, resetDb, createStudent } from './helpers';
import { habitView, recordStudy, updateHabit } from '../src/utils/habit.js';

// Review-12: a new habit (created in Asia/Baku) moved to a western zone must not lose its first day.

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); });

const at = (iso: string) => new Date(iso);
const TEN_MIN = 600;

describe('timezone change right after the habit is created', () => {
  it('Baku → Berlin at 01:00 Baku: today (Berlin) counts', async () => {
    const st = await createStudent(app.prisma);
    // 2026-11-03 01:00 Baku = 2026-11-02 22:00 Berlin
    const now = at('2026-11-02T21:00:00Z');
    await habitView(app.prisma, st.id, now); // created, settled through Baku "yesterday" = 11-02
    const v0 = await updateHabit(app.prisma, st.id, { timezone: 'Europe/Berlin' }, now);
    expect(v0.today.date).toBe('2026-11-02');
    await recordStudy(app.prisma, st.id, { seconds: TEN_MIN }, at('2026-11-02T21:30:00Z'));
    const v = await habitView(app.prisma, st.id, at('2026-11-02T22:00:00Z'));
    expect(v.today).toMatchObject({ date: '2026-11-02', goalMet: true });
    expect(v.streak).toBe(1);
    // next Berlin day: the first day stays counted
    expect((await habitView(app.prisma, st.id, at('2026-11-03T09:00:00Z'))).streak).toBe(1);
  });

  it('Baku → America/New_York: today (New York) counts', async () => {
    const st = await createStudent(app.prisma);
    const now = at('2026-11-02T22:00:00Z'); // 11-03 02:00 Baku, 11-02 17:00 New York
    await habitView(app.prisma, st.id, now);
    await updateHabit(app.prisma, st.id, { timezone: 'America/New_York' }, now);
    await recordStudy(app.prisma, st.id, { seconds: TEN_MIN }, at('2026-11-02T23:00:00Z'));
    const v = await habitView(app.prisma, st.id, at('2026-11-02T23:30:00Z'));
    expect(v.today).toMatchObject({ date: '2026-11-02', goalMet: true });
    expect(v.streak).toBe(1);
  });

  it('east (Berlin → Baku): nothing is handed back, the day still counts', async () => {
    const st = await createStudent(app.prisma);
    const now = at('2026-11-02T08:00:00Z');
    await habitView(app.prisma, st.id, now);
    await updateHabit(app.prisma, st.id, { timezone: 'Europe/Berlin' }, now);
    await recordStudy(app.prisma, st.id, { seconds: TEN_MIN }, at('2026-11-02T09:00:00Z'));
    const v = await updateHabit(app.prisma, st.id, { timezone: 'Asia/Baku' }, at('2026-11-02T10:00:00Z'));
    expect(v.streak).toBe(1);
    expect((await habitView(app.prisma, st.id, at('2026-11-03T08:00:00Z'))).streak).toBe(1);
  });

  it('east (New York → Baku) late in the New York evening: the jump forward keeps the streak', async () => {
    const st = await createStudent(app.prisma);
    await habitView(app.prisma, st.id, at('2026-11-02T13:00:00Z'));
    await updateHabit(app.prisma, st.id, { timezone: 'America/New_York' }, at('2026-11-02T13:00:00Z'));
    await recordStudy(app.prisma, st.id, { seconds: TEN_MIN }, at('2026-11-02T20:00:00Z')); // 15:00 New York
    const v = await updateHabit(app.prisma, st.id, { timezone: 'Asia/Baku' }, at('2026-11-03T03:00:00Z')); // 07:00 Baku 11-03
    expect(v.today.date).toBe('2026-11-03');
    expect(v.streak).toBe(1);
  });

  it('a day that already counted is not handed back (no double count)', async () => {
    const st = await createStudent(app.prisma);
    await habitView(app.prisma, st.id, at('2026-11-01T08:00:00Z'));
    await recordStudy(app.prisma, st.id, { seconds: TEN_MIN }, at('2026-11-02T08:00:00Z')); // 11-02 met (Baku)
    // 11-03 01:00 Baku: 11-02 is settled and met; move to Berlin (still 11-02 there)
    const v = await updateHabit(app.prisma, st.id, { timezone: 'Europe/Berlin' }, at('2026-11-02T21:00:00Z'));
    expect(v.streak).toBe(1);
    await recordStudy(app.prisma, st.id, { seconds: TEN_MIN }, at('2026-11-02T21:30:00Z'));
    expect((await habitView(app.prisma, st.id, at('2026-11-02T22:00:00Z'))).streak).toBe(1);
    expect((await habitView(app.prisma, st.id, at('2026-11-03T22:00:00Z'))).streak).toBe(1);
  });
});
