import { bakuDateString } from './activity.js';

/**
 * Monthly tuition: which months of an enrollment are due and which are paid.
 *
 *  - The fee of an enrollment = StudentCourse.monthlyFee, or Course.price when it is null.
 *  - Months due: from the month of StudentCourse.startDate (fallback: the group's start date) to the
 *    current month in Asia/Baku. ACTIVE enrollments run to the current month; COMPLETED / DROPPED ones
 *    to the month of endDate (or of the last payment when no end date is set). An end date in the
 *    past also stops an ACTIVE enrollment.
 *  - Without any start date only the current month is due (flagged `startUnknown`).
 *  - A month is paid when a Payment row exists for it; a payment for a month outside the range is
 *    still listed (paid in advance / before the start).
 */

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
/** Never list more than this many months per enrollment (safety for a bad start date). */
const MAX_MONTHS = 60;

/** "YYYY-MM" of a date in Asia/Baku. */
export function monthOf(d: Date): string {
  return bakuDateString(d).slice(0, 7);
}

export function currentMonth(now: Date = new Date()): string {
  return monthOf(now);
}

export function nextMonth(m: string): string {
  let y = Number(m.slice(0, 4));
  let mo = Number(m.slice(5, 7)) + 1;
  if (mo > 12) { mo = 1; y += 1; }
  return `${y}-${String(mo).padStart(2, '0')}`;
}

/** Inclusive list of months from `from` to `to` ("YYYY-MM"), capped to the last MAX_MONTHS. */
export function monthRange(from: string, to: string): string[] {
  if (from > to) return [];
  const out: string[] = [];
  for (let m = from; m <= to; m = nextMonth(m)) out.push(m);
  return out.slice(-MAX_MONTHS);
}

const toNum = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export interface EnrollmentLike {
  status: string;
  startDate: Date | null;
  endDate: Date | null;
  monthlyFee: unknown; // Prisma.Decimal | null
  course: { price: unknown };
  group?: { startDate: Date | null } | null;
}

export interface PaymentLike {
  month: string;
  amount: unknown;
  paidAt: Date;
  method: string | null;
  note: string | null;
}

export interface MonthState {
  month: string;
  due: boolean; // inside the period the student has to pay for
  paid: boolean;
  amount: number | null; // paid amount
  paidAt: string | null;
  method: string | null;
  note: string | null;
}

export interface EnrollmentPayments {
  monthlyFee: number | null; // effective fee (enrollment or course price)
  feeSource: 'enrollment' | 'course' | 'none';
  startUnknown: boolean;
  months: MonthState[];
  paidMonths: number;
  debtMonths: string[];
  debtAmount: number;
  paidTotal: number;
  currentMonthPaid: boolean | null; // null = the current month is not due
}

export function enrollmentPayments(e: EnrollmentLike, payments: PaymentLike[], now: Date = new Date()): EnrollmentPayments {
  const own = toNum(e.monthlyFee);
  const coursePrice = toNum(e.course.price);
  const monthlyFee = own ?? coursePrice;
  const feeSource = own !== null ? 'enrollment' : coursePrice !== null ? 'course' : 'none';

  const cur = currentMonth(now);
  const start = e.startDate || e.group?.startDate || null;
  const byMonth = new Map(payments.map((p) => [p.month, p]));
  const lastPaid = payments.map((p) => p.month).sort().pop() || null;

  let from = start ? monthOf(start) : cur;
  let to: string;
  if (e.status === 'ACTIVE') {
    to = cur;
    if (e.endDate && monthOf(e.endDate) < cur) to = monthOf(e.endDate);
  } else {
    to = e.endDate ? monthOf(e.endDate) : (lastPaid || '');
    if (to > cur) to = cur;
    if (!e.endDate && !start) from = lastPaid || cur;
  }
  const dueMonths = to ? monthRange(from, to) : [];
  const dueSet = new Set(dueMonths);
  const all = [...new Set([...dueMonths, ...byMonth.keys()])].sort();

  const months: MonthState[] = all.map((m) => {
    const p = byMonth.get(m);
    return {
      month: m,
      due: dueSet.has(m),
      paid: !!p,
      amount: p ? toNum(p.amount) : null,
      paidAt: p ? p.paidAt.toISOString() : null,
      method: p?.method ?? null,
      note: p?.note ?? null,
    };
  });
  const debtMonths = months.filter((m) => m.due && !m.paid).map((m) => m.month);
  const paidTotal = months.reduce((s, m) => s + (m.amount || 0), 0);
  return {
    monthlyFee,
    feeSource,
    startUnknown: !start,
    months,
    paidMonths: months.filter((m) => m.paid).length,
    debtMonths,
    debtAmount: Math.round(debtMonths.length * (monthlyFee || 0) * 100) / 100,
    paidTotal: Math.round(paidTotal * 100) / 100,
    currentMonthPaid: dueSet.has(cur) ? byMonth.has(cur) : null,
  };
}
