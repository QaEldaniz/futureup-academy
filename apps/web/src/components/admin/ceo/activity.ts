/** Types and helpers of the CEO «Student activity» page (/admin/ceo/activity). */
import type { CeoStudent, LocalizedTitle } from './shared';

export type PeriodKey = '7d' | '30d' | '90d' | 'all' | 'custom';
export interface Range { period: PeriodKey; from: string | null; to: string }

export interface AttendanceCounts { present: number; late: number; absent: number; excused: number; total: number; percent: number | null }

export interface TimeStat {
  totalSeconds: number; activeSeconds: number; webSeconds: number; mobileSeconds: number; unsplitSeconds: number;
  activeDays: number; avgMinutesPerDay: number | null;
  lastSeenAt: string | null; lastWebAt: string | null; lastMobileAt: string | null;
}

export type RiskReason = 'inactive' | 'attendance' | 'grade' | 'overdue';
export type RiskLevel = 'ok' | 'medium' | 'high';

export interface CourseActivity {
  course: LocalizedTitle;
  group: { id: string; name: string } | null;
  status: string;
  lessons: { opened: number; completed: number; percent: number | null };
  quizAvg: number | null; quizzesDone: number; quizzesPassed: number; quizzesTotal: number;
  assignmentAvg: number | null; assignmentsSubmitted: number; assignmentsGraded: number; assignmentsTotal: number; assignmentsOverdue: number;
  journalAvg: number | null; journalCount: number; overall: number | null;
  attendance: AttendanceCounts;
}

export interface StudentActivityRow {
  student: CeoStudent;
  courses: CourseActivity[];
  time: TimeStat;
  lessons: { opened: number; completed: number; percent: number | null };
  quizzes: { avg: number | null; done: number; passed: number; total: number };
  assignments: { avg: number | null; submitted: number; total: number; overdue: number };
  overall: number | null;
  attendance: AttendanceCounts;
  risk: { level: RiskLevel; reasons: RiskReason[] };
}

export interface ActivityResponse {
  range: Range;
  summary: {
    students: number; activeStudents: number; totalSeconds: number; webSeconds: number; mobileSeconds: number;
    unsplitSeconds: number; attendancePercent: number | null; atRisk: number;
  };
  students: StudentActivityRow[];
}

export interface ActivityDetail {
  range: Range;
  student: CeoStudent;
  courses: Array<{ course: LocalizedTitle; group: { id: string; name: string } | null; status: string }>;
  days: Array<{ date: string; webSeconds: number; mobileSeconds: number; activeSeconds: number; totalSeconds: number; quizzes: number; assignments: number; attendance: string | null }>;
  quizzes: Array<{ id: string; title: string; courseId: string; kind: string; passingScore: number; best: number | null; attempts: number; lastAt: string | null; passed: boolean | null }>;
  assignments: Array<{ id: string; title: string; courseId: string; dueDate: string | null; maxScore: number; status: string; submittedAt: string | null; grade: number | null; percent: number | null; overdue: boolean }>;
  attendance: Array<{ date: string; status: string; courseId: string }>;
}

/** 45000 s -> "12 ч 30 мин" (units from the translations). */
export function duration(seconds: number, h: string, m: string): string {
  const mins = Math.round(seconds / 60);
  if (mins <= 0) return `0 ${m}`;
  const hh = Math.floor(mins / 60);
  const mm = mins % 60;
  if (!hh) return `${mm} ${m}`;
  return mm ? `${hh} ${h} ${mm} ${m}` : `${hh} ${h}`;
}

const SHORT_DATE = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Baku' });
/** "21.11.2026" in every locale (az-AZ Intl output differs between browsers). */
export const shortDate = (iso: string) => SHORT_DATE.format(new Date(iso));

export const ATTENDANCE_COLORS: Record<string, string> = {
  PRESENT: 'bg-emerald-500',
  LATE: 'bg-amber-400',
  ABSENT: 'bg-red-500',
  EXCUSED: 'bg-sky-400',
};

export const RISK_BADGE: Record<RiskLevel, string> = {
  ok: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  medium: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
  high: 'bg-red-500/10 text-red-700 dark:text-red-400',
};

/** Attendance % colour: ≥ 85 green, ≥ 70 amber, else red. */
export function attendanceClass(v: number | null): string {
  if (v === null) return 'text-gray-500 dark:text-gray-400';
  if (v >= 85) return 'text-emerald-700 dark:text-emerald-400';
  if (v >= 70) return 'text-amber-700 dark:text-amber-400';
  return 'text-red-600 dark:text-red-400';
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Downloads rows as a UTF-8 CSV (with BOM, so Excel opens Cyrillic / Azerbaijani letters correctly). */
export function downloadCsv(filename: string, header: string[], rows: unknown[][]) {
  const text = '﻿' + [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
