/**
 * Display logic for the streak / daily goal (M4-01, M4-02). All numbers come from the server
 * (GET /api/student/habit); the app only formats them. Pure functions, unit-tested.
 */
import type { Habit } from './api/types';

export type GoalOption = { type: 'minutes' | 'lessons'; value: number };
export const GOAL_OPTIONS: GoalOption[] = [
  { type: 'minutes', value: 5 },
  { type: 'minutes', value: 10 },
  { type: 'minutes', value: 20 },
  { type: 'lessons', value: 1 },
];

export interface GoalProgress {
  done: number;
  target: number;
  /** 0..1 for the ring */
  ratio: number;
  met: boolean;
  unit: 'minutes' | 'lessons';
}

export function goalProgress(h: Pick<Habit, 'dailyGoal' | 'today'>): GoalProgress {
  const unit = h.dailyGoal.type;
  const target = Math.max(1, h.dailyGoal.value || 1);
  const done = Math.max(0, unit === 'lessons' ? h.today.lessonsCompleted : h.today.minutes);
  const met = !!h.today.goalMet || done >= target;
  return { done, target, ratio: met ? 1 : Math.min(1, done / target), met, unit };
}

export type StreakState = 'none' | 'active' | 'atRisk' | 'vacation';

/** active = today already counts; atRisk = streak alive but today's goal not met yet. */
export function streakState(h: Pick<Habit, 'streak' | 'today' | 'vacationUntil'>, today: string = h.today.date): StreakState {
  if (h.vacationUntil && h.vacationUntil >= today) return 'vacation';
  if (h.today.goalMet) return 'active';
  if (h.streak > 0) return 'atRisk';
  return 'none';
}

export interface DayDot {
  date: string;
  met: boolean;
  /** missed, but a streak freeze covered it (shown with a snowflake, not as a missed day) */
  frozen: boolean;
  isToday: boolean;
}

/** Seven dots Mon..today style: the last 7 days ending today (missing days count as not met). */
export function lastSevenDays(h: Pick<Habit, 'last7' | 'today'>): DayDot[] {
  const byDate = new Map(h.last7.map((d) => [d.date, d]));
  const end = Date.parse(`${h.today.date}T00:00:00Z`);
  const out: DayDot[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(end - i * 86_400_000).toISOString().slice(0, 10);
    const day = byDate.get(d);
    const met = i === 0 ? !!h.today.goalMet : !!day?.goalMet;
    out.push({ date: d, met, frozen: !met && !!day?.frozen, isToday: i === 0 });
  }
  return out;
}

/**
 * Hour shown for the study reminder: the chosen hour, otherwise the server's actual reminder
 * hour (v1.1 reminderHour = the usual study hour or 19). `auto` = the student did not choose one.
 */
export function reminderTime(h: Pick<Habit, 'preferredHour' | 'reminderHour'>): { hour: number; auto: boolean } {
  if (h.preferredHour != null) return { hour: h.preferredHour, auto: false };
  const r = h.reminderHour;
  return { hour: typeof r === 'number' && r >= 0 && r <= 23 ? r : 19, auto: true };
}

export function isSameGoal(a: GoalOption, b: GoalOption) {
  return a.type === b.type && a.value === b.value;
}

/** Plural category for az/ru/en day counters ("1 день / 2 дня / 5 дней"). */
export function pluralCategory(n: number, locale: 'az' | 'ru' | 'en'): 'one' | 'few' | 'many' {
  if (locale === 'ru') {
    const n10 = n % 10;
    const n100 = n % 100;
    if (n10 === 1 && n100 !== 11) return 'one';
    if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return 'few';
    return 'many';
  }
  if (locale === 'en') return n === 1 ? 'one' : 'many';
  return 'one'; // Azerbaijani nouns do not change after numerals
}

/** Snapshot written for the home-screen widget. */
export interface WidgetSnapshot {
  streak: number;
  goalRatio: number;
  goalMet: boolean;
  goalLabel: string;
  nextLessonTitle: string | null;
  nextLessonUrl: string | null;
  updatedAt: string;
}
