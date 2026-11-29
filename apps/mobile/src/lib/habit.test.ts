import type { Enrollment, Habit } from './api/types';
import { goalProgress, lastSevenDays, pluralCategory, reminderTime, streakState } from './habit';
import { compareVersions, isUpdateRequired } from './semver';
import { buildWidgetSnapshot } from './widget';

const base: Habit = {
  dailyGoal: { type: 'minutes', value: 10 },
  timezone: 'Asia/Baku',
  streak: 12,
  bestStreak: 20,
  freezes: 1,
  vacationUntil: null,
  remindersEnabled: true,
  preferredHour: 19,
  today: { date: '2026-11-30', minutes: 6, lessonsCompleted: 0, goalMet: false },
  last7: [{ date: '2026-11-24', goalMet: true }, { date: '2026-11-29', goalMet: true }],
};

describe('daily goal ring', () => {
  it('minutes goal: ratio of minutes', () => {
    expect(goalProgress(base)).toEqual({ done: 6, target: 10, ratio: 0.6, met: false, unit: 'minutes' });
  });

  it('lessons goal uses lessonsCompleted', () => {
    const g = goalProgress({ ...base, dailyGoal: { type: 'lessons', value: 1 }, today: { ...base.today, lessonsCompleted: 1 } });
    expect(g).toMatchObject({ done: 1, target: 1, ratio: 1, met: true, unit: 'lessons' });
  });

  it('the server goalMet flag wins (ring full)', () => {
    expect(goalProgress({ ...base, today: { ...base.today, minutes: 3, goalMet: true } }).ratio).toBe(1);
  });

  it('caps at 1 and survives bad values', () => {
    expect(goalProgress({ ...base, today: { ...base.today, minutes: 45 } }).ratio).toBe(1);
    expect(goalProgress({ ...base, dailyGoal: { type: 'minutes', value: 0 }, today: { ...base.today, minutes: -3 } })).toMatchObject({ done: 0, target: 1 });
  });
});

describe('streak state', () => {
  it('at risk while today is not done', () => expect(streakState(base)).toBe('atRisk'));
  it('active once the goal is met', () => expect(streakState({ ...base, today: { ...base.today, goalMet: true } })).toBe('active'));
  it('none without a streak', () => expect(streakState({ ...base, streak: 0 })).toBe('none'));
  it('vacation while vacationUntil is today or later', () => {
    expect(streakState({ ...base, vacationUntil: '2026-11-30' })).toBe('vacation');
    expect(streakState({ ...base, vacationUntil: '2026-11-29' })).toBe('atRisk');
  });
});

describe('last 7 days', () => {
  it('ends today, fills missing days as not met, marks today', () => {
    const days = lastSevenDays(base);
    expect(days).toHaveLength(7);
    expect(days[0]).toEqual({ date: '2026-11-24', met: true, frozen: false, isToday: false });
    expect(days[5]).toEqual({ date: '2026-11-29', met: true, frozen: false, isToday: false });
    expect(days[6]).toEqual({ date: '2026-11-30', met: false, frozen: false, isToday: true });
    expect(days.filter((d) => d.met)).toHaveLength(2);
  });

  it('a missed day covered by a freeze is "frozen", not missed (v1.1 last7[].frozen)', () => {
    const days = lastSevenDays({ ...base, last7: [{ date: '2026-11-27', goalMet: false, frozen: true }, { date: '2026-11-28', goalMet: false, frozen: false }] });
    expect(days.find((d) => d.date === '2026-11-27')).toMatchObject({ met: false, frozen: true });
    expect(days.find((d) => d.date === '2026-11-28')).toMatchObject({ met: false, frozen: false });
  });

  it('crosses month boundaries', () => {
    const days = lastSevenDays({ ...base, last7: [], today: { ...base.today, date: '2026-12-02' } });
    expect(days.map((d) => d.date)).toEqual(['2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']);
  });
});

describe('plurals', () => {
  it('russian', () => {
    expect([1, 2, 5, 11, 12, 21, 22, 25, 111].map((n) => pluralCategory(n, 'ru'))).toEqual(['one', 'few', 'many', 'many', 'many', 'one', 'few', 'many', 'many']);
  });
  it('english / azerbaijani', () => {
    expect(pluralCategory(1, 'en')).toBe('one');
    expect(pluralCategory(3, 'en')).toBe('many');
    expect(pluralCategory(3, 'az')).toBe('one');
  });
});

describe('widget snapshot', () => {
  const t = (k: string, p?: Record<string, string | number>) => `${k}${p ? JSON.stringify(p) : ''}`;
  const tField = (item: object | null | undefined, f: string) => String((item as Record<string, string>)?.[`${f}En`] ?? '—');
  const resume = {
    course: { id: 'c1' },
    nextLesson: { id: 'l2', titleEn: 'Loops', titleAz: 'Dövrlər', titleRu: 'Циклы' },
  } as unknown as Enrollment;

  it('streak, ring and a deep link to the next lesson', () => {
    const s = buildWidgetSnapshot({ habit: base, resume, t, tField, now: new Date('2026-11-30T12:00:00Z') });
    expect(s).toEqual({
      streak: 12, goalRatio: 0.6, goalMet: false, goalLabel: 'mGoalMinutesProgress{"done":6,"target":10}',
      nextLessonTitle: 'Loops', nextLessonUrl: 'futureup://course/c1/lesson/l2', updatedAt: '2026-11-30T12:00:00.000Z',
    });
  });

  it('works without the habit endpoint', () => {
    const s = buildWidgetSnapshot({ habit: null, resume: null, t, tField });
    expect(s).toMatchObject({ streak: 0, goalRatio: 0, nextLessonUrl: null, goalLabel: 'continueLearning' });
  });
});

describe('update required (minVersion)', () => {
  it('compares semver numerically', () => {
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('1.2.0', '1.10.0')).toBe(-1);
    expect(compareVersions('2.0', '1.9.9')).toBe(1);
    expect(compareVersions('v1.0.1-beta.1', '1.0.1')).toBe(0);
  });
  it('blocks only versions below minVersion', () => {
    expect(isUpdateRequired('1.0.0', '1.1.0')).toBe(true);
    expect(isUpdateRequired('1.1.0', '1.1.0')).toBe(false);
    expect(isUpdateRequired('1.0.0', null)).toBe(false);
  });
});

describe('reminder time', () => {
  it('chosen hour wins', () => expect(reminderTime({ preferredHour: 8, reminderHour: 19 })).toEqual({ hour: 8, auto: false }));
  it('no chosen hour: the server reminderHour, marked auto', () => {
    expect(reminderTime({ preferredHour: null, reminderHour: 17 })).toEqual({ hour: 17, auto: true });
  });
  it('old server without reminderHour: 19, auto', () => {
    expect(reminderTime({ preferredHour: null })).toEqual({ hour: 19, auto: true });
    expect(reminderTime({ preferredHour: null, reminderHour: null })).toEqual({ hour: 19, auto: true });
  });
});
