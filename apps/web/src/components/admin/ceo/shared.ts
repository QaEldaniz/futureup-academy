/** Types and formatting helpers of the CEO dashboard (/admin/ceo) and the payments UI. */

export interface LocalizedTitle { id: string; titleAz: string; titleRu: string; titleEn: string }

export interface MonthState {
  month: string; // YYYY-MM
  due: boolean;
  paid: boolean;
  amount: number | null;
  paidAt: string | null;
  method: string | null;
  note: string | null;
}

export interface EnrollmentPaymentsView {
  courseId: string;
  course: LocalizedTitle;
  group: { id: string; name: string } | null;
  status: string;
  startDate: string | null;
  endDate: string | null;
  monthlyFee: number | null;
  feeSource: 'enrollment' | 'course' | 'none';
  startUnknown: boolean;
  months: MonthState[];
  paidMonths: number;
  debtMonths: string[];
  debtAmount: number;
  paidTotal: number;
  currentMonthPaid: boolean | null;
}

export interface CeoStudent { id: string; name: string; email: string; phone: string | null; isActive: boolean }

export interface StudentPaymentsRow {
  student: CeoStudent;
  enrollments: EnrollmentPaymentsView[];
  debtAmount: number;
  debtMonths: number;
}

export interface CeoFilters {
  courses: Array<LocalizedTitle & { groups: Array<{ id: string; name: string }> }>;
}

const INTL_LOCALE: Record<string, string> = { az: 'az-AZ', ru: 'ru-RU', en: 'en-GB' };
export const intlLocale = (locale: string) => INTL_LOCALE[locale] || 'az-AZ';

/** 150 -> "150 ₼", 99.5 -> "99.50 ₼" */
export function azn(v: number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  const s = Number.isInteger(v) ? String(v) : v.toFixed(2);
  return `${s.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ₼`;
}

/** "2026-11" -> "Nov 2026" / "нояб. 2026" */
export function monthLabel(m: string, locale: string, withYear = true): string {
  const d = new Date(`${m}-01T00:00:00Z`);
  return new Intl.DateTimeFormat(intlLocale(locale), { month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' }).format(d);
}

export function dateLabel(iso: string | null | undefined, locale: string): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Baku' }).format(new Date(iso));
}

/** 0-100 score colour (green / amber / red). */
export function scoreClass(v: number | null): string {
  if (v === null) return 'text-gray-500 dark:text-gray-400';
  if (v >= 80) return 'text-emerald-700 dark:text-emerald-400';
  if (v >= 60) return 'text-amber-700 dark:text-amber-400';
  return 'text-red-600 dark:text-red-400';
}

export const isFullAdmin = (u: { type?: string; role?: string } | null | undefined) =>
  u?.type === 'admin' && (u.role === 'ADMIN' || u.role === 'SUPER_ADMIN');
