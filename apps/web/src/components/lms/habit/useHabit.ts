'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { authFetch } from '@/lib/auth-fetch';
import { isViewAsTab } from '@/lib/view-as';
import { useAuthStore } from '@/stores/auth';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

/** GET /api/student/habit (docs/mobile/API-CONTRACT.md, «Привычка»). */
export interface HabitView {
  dailyGoal: { type: 'minutes' | 'lessons'; value: number };
  timezone: string;
  streak: number;
  bestStreak: number;
  freezes: number;
  vacationUntil: string | null;
  remindersEnabled: boolean;
  preferredHour: number | null;
  reminderHour: number;
  today: { date: string; minutes: number; lessonsCompleted: number; quizzesCompleted: number; assignmentsSubmitted: number; goalMet: boolean };
  last7: Array<{ date: string; goalMet: boolean; frozen: boolean }>;
}

export type HabitPatch = Partial<Pick<HabitView, 'dailyGoal' | 'timezone' | 'remindersEnabled' | 'preferredHour' | 'vacationUntil'>>;

export const GOAL_CHOICES: HabitView['dailyGoal'][] = [
  { type: 'minutes', value: 5 },
  { type: 'minutes', value: 10 },
  { type: 'minutes', value: 20 },
  { type: 'lessons', value: 1 },
];
export const MAX_FREEZES = 2;
export const MAX_VACATION_DAYS = 60;
/** Server default of StudentHabit.timezone: a habit still on it has never had its timezone chosen. */
const SERVER_DEFAULT_TZ = 'Asia/Baku';

/** Progress of today towards the goal: done / target and 0..1. */
export function goalProgress(h: HabitView) {
  const done = h.dailyGoal.type === 'lessons' ? h.today.lessonsCompleted : h.today.minutes;
  const target = h.dailyGoal.value;
  const met = h.today.goalMet || done >= target;
  return { done, target, met, ratio: met ? 1 : Math.max(0, Math.min(1, done / target)) };
}

export const browserTimeZone = (): string | null => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
};

/** YYYY-MM-DD + n days (calendar arithmetic, no timezone involved). */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Vacation counts while vacationUntil >= today (inclusive). */
export const onVacation = (h: HabitView) => !!h.vacationUntil && h.vacationUntil >= h.today.date;

// localStorage marker: the timezone of this student was already auto-synced (or chosen) in this browser
const tzKey = (studentId: string) => `fu_habit_tz_${studentId}`;
export function markTimezoneChosen(studentId: string | undefined) {
  if (!studentId) return;
  try { localStorage.setItem(tzKey(studentId), 'manual'); } catch { /* storage blocked */ }
}

type Status = 'loading' | 'ready' | 'unavailable';

async function putHabit(patch: HabitPatch): Promise<HabitView> {
  const res = await authFetch(`${API_URL}/api/student/habit`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const d = await res.json().catch(() => null);
  if (!res.ok || !d?.success || !d.data) throw new Error(d?.code || `HTTP ${res.status}`);
  return d.data as HabitView;
}

/**
 * Daily goal + streak of the signed-in student.
 * - `status: 'unavailable'` when the endpoint is missing (404) or fails: callers render nothing.
 * - `update(patch)` is optimistic; on an error it rolls back and re-reads the server state.
 * - Once per browser, a habit still on the server default timezone is moved to the browser's
 *   timezone (never in a read-only "view as student" tab).
 */
export function useHabit() {
  const studentId = useAuthStore((s) => s.user?.id);
  const [habit, setHabit] = useState<HabitView | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const [saving, setSaving] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const current = useRef<HabitView | null>(null);
  current.current = habit;

  const load = useCallback(async () => {
    try {
      const res = await authFetch(`${API_URL}/api/student/habit`);
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.success || !d.data) {
        setStatus('unavailable');
        return null;
      }
      setHabit(d.data);
      setStatus('ready');
      return d.data as HabitView;
    } catch {
      setStatus('unavailable');
      return null;
    }
  }, []);

  const update = useCallback(async (patch: HabitPatch) => {
    const before = current.current;
    if (!before) return false;
    const mySeq = ++seq.current;
    setError(null);
    setHabit({ ...before, ...patch });
    setSaving((n) => n + 1);
    try {
      const fresh = await putHabit(patch);
      if (mySeq === seq.current) setHabit(fresh);
      return true;
    } catch (e) {
      if (mySeq === seq.current) setHabit(before);
      setError(e instanceof Error ? e.message : 'ERROR');
      load(); // the server state is the truth (another change may have been in flight)
      return false;
    } finally {
      setSaving((n) => n - 1);
    }
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    load().then(async (h) => {
      if (cancelled || !h || !studentId || isViewAsTab()) return;
      const tz = browserTimeZone();
      if (!tz || tz === h.timezone || h.timezone !== SERVER_DEFAULT_TZ) return;
      try {
        if (localStorage.getItem(tzKey(studentId))) return;
        localStorage.setItem(tzKey(studentId), 'auto'); // once, even if the request fails
      } catch {
        return;
      }
      try {
        const fresh = await putHabit({ timezone: tz });
        if (!cancelled) setHabit(fresh);
      } catch { /* not critical: the user can pick the timezone in the settings */ }
    });
    return () => { cancelled = true; };
  }, [load, studentId]);

  return { habit, status, saving: saving > 0, error, clearError: () => setError(null), update, reload: load };
}
