import { bakuDateString } from './activity.js';

/**
 * Helpers of the CEO "student activity" report (GET /api/admin/ceo/activity).
 * Dates are Asia/Baku calendar days ("YYYY-MM-DD").
 */

export type PeriodKey = '7d' | '30d' | '90d' | 'all' | 'custom';

export interface Period {
  period: PeriodKey;
  /** first day (inclusive), null = since the beginning */
  from: string | null;
  /** last day (inclusive) */
  to: string;
}

const DAY_MS = 86400_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s: unknown): s is string => typeof s === 'string' && DATE_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

/** "YYYY-MM-DD" + n days. */
export function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** period=7d|30d|90d|all|custom (&from=&to=); anything invalid falls back to 30d. Custom range is capped at 366 days. */
export function parsePeriod(q: Record<string, string | undefined>, now: Date = new Date()): Period {
  const today = bakuDateString(now);
  const p = q.period;
  if (p === 'all') return { period: 'all', from: null, to: today };
  if (p === 'custom' && validDate(q.from)) {
    let to = validDate(q.to) ? q.to : today;
    if (to > today) to = today;
    let from = q.from;
    if (from > to) [from, to] = [to, from];
    if (Date.parse(to) - Date.parse(from) > 365 * DAY_MS) from = addDays(to, -365);
    return { period: 'custom', from, to };
  }
  const days = p === '7d' ? 7 : p === '90d' ? 90 : 30;
  return { period: p === '7d' || p === '90d' ? p : '30d', from: addDays(today, -(days - 1)), to: today };
}

/** Bounds for a @db.Date column (StudentActivity.date): 00:00 UTC of the Baku day. */
export function dateColumnRange(r: Period) {
  return {
    ...(r.from ? { gte: new Date(`${r.from}T00:00:00.000Z`) } : {}),
    lte: new Date(`${r.to}T00:00:00.000Z`),
  };
}

/**
 * Bounds for timestamps (attendance dates, attempts, submissions): [00:00 Baku of `from`, 00:00 Baku of `to`+1).
 * Attendance dates are "server-local midnight" — both 00:00 UTC and 00:00 Baku of a day fall inside its window.
 */
export function timeRange(r: Period) {
  return {
    ...(r.from ? { gte: new Date(`${r.from}T00:00:00.000+04:00`) } : {}),
    lt: new Date(`${addDays(r.to, 1)}T00:00:00.000+04:00`),
  };
}

/** All days from..to inclusive. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 800; d = addDays(d, 1)) out.push(d);
  return out;
}

export interface AttendanceCounts { present: number; late: number; absent: number; excused: number; total: number; percent: number | null }

export const emptyAttendance = (): AttendanceCounts => ({ present: 0, late: 0, absent: 0, excused: 0, total: 0, percent: null });

export function addAttendance(a: AttendanceCounts, status: string, n: number) {
  if (status === 'PRESENT') a.present += n;
  else if (status === 'LATE') a.late += n;
  else if (status === 'ABSENT') a.absent += n;
  else if (status === 'EXCUSED') a.excused += n;
  else return;
  a.total += n;
}

/** Attendance % = (present + late) / (present + late + absent); excused marks are not counted. */
export function attendancePercent(a: AttendanceCounts): number | null {
  const base = a.present + a.late + a.absent;
  return base ? Math.round(((a.present + a.late) / base) * 1000) / 10 : null;
}

export const RISK_INACTIVE_DAYS = 7;
export const RISK_ATTENDANCE = 70;
export const RISK_OVERALL = 60;
export const RISK_OVERDUE = 3;
/** «Almost nothing done»: less than this share of the available quizzes AND of the required assignments. */
export const RISK_LOW_WORK_SHARE = 0.1;
/** The work is judged once the group's first lesson was opened this many days ago … */
export const RISK_RUNNING_DAYS = 7;
/** … or this many lessons are opened for the group. */
export const RISK_RUNNING_LESSONS = 5;

export type RiskReason = 'never_logged_in' | 'inactive' | 'low_work' | 'attendance' | 'grade' | 'overdue';

/** Available graded work of a student (required assignments only, see student-progress.ts). */
export interface WorkStat { quizzesDone: number; quizzesTotal: number; assignmentsSubmitted: number; assignmentsTotal: number }

/**
 * Has the course been running long enough for the group to judge the student's work?
 * `opened` = the lessons opened for the group (openedAt): 5+ lessons, or the first one opened 7+ days ago.
 */
export function courseRunning(opened: Array<{ openedAt: Date | null }>, now: Date = new Date()): boolean {
  const at = opened.map((r) => r.openedAt?.getTime()).filter((x): x is number => x !== undefined);
  if (at.length >= RISK_RUNNING_LESSONS) return true;
  return at.length > 0 && now.getTime() - Math.min(...at) >= RISK_RUNNING_DAYS * DAY_MS;
}

/** Less than 10% of the available quizzes and of the required assignments done (and there is work to do). */
export function lowWork(w: WorkStat | null | undefined): boolean {
  if (!w || w.quizzesTotal + w.assignmentsTotal === 0) return false;
  const low = (done: number, total: number) => total === 0 || done / total < RISK_LOW_WORK_SHARE;
  return low(w.quizzesDone, w.quizzesTotal) && low(w.assignmentsSubmitted, w.assignmentsTotal);
}

/**
 * Risk flag of a student:
 * - never logged in (no login, no activity at all) → always high (`never_logged_in` replaces `inactive`
 *   and `low_work`);
 * - no activity 7+ days → `inactive`;
 * - `work` given (only courses running long enough, see courseRunning) and less than 10% of the available
 *   quizzes AND of the required assignments done → `low_work` («почти ничего не сделал»); nothing done at all
 *   (0 quizzes and 0 assignments) → high by itself;
 * - attendance < 70% (no attendance marks = null = not judged, neither good nor bad) → `attendance`;
 * - overall < 60 → `grade`; 3+ overdue required assignments → `overdue`.
 * Level: high when never logged in, nothing done at all, or 2+ reasons; medium with 1 reason; ok otherwise.
 */
export function riskOf(
  s: {
    lastSeenAt: Date | null; attendancePercent: number | null; overall: number | null; overdue: number;
    neverLoggedIn?: boolean; work?: WorkStat | null;
  },
  now: Date = new Date(),
): { level: 'ok' | 'medium' | 'high'; reasons: RiskReason[] } {
  const reasons: RiskReason[] = [];
  if (s.neverLoggedIn) reasons.push('never_logged_in');
  else if (!s.lastSeenAt || now.getTime() - s.lastSeenAt.getTime() >= RISK_INACTIVE_DAYS * DAY_MS) reasons.push('inactive');
  const low = !s.neverLoggedIn && lowWork(s.work);
  if (low) reasons.push('low_work');
  if (s.attendancePercent !== null && s.attendancePercent < RISK_ATTENDANCE) reasons.push('attendance');
  if (s.overall !== null && s.overall < RISK_OVERALL) reasons.push('grade');
  if (s.overdue >= RISK_OVERDUE) reasons.push('overdue');
  const nothing = low && s.work!.quizzesDone === 0 && s.work!.assignmentsSubmitted === 0;
  const level = s.neverLoggedIn || nothing || reasons.length >= 2 ? 'high' : reasons.length === 1 ? 'medium' : 'ok';
  return { level, reasons };
}

/** Default pass mark of a quiz without passingScore. */
export const DEFAULT_PASS = 60;
