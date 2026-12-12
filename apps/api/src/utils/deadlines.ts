import type { PrismaClient } from '@prisma/client';
import type { StudentAccess } from './lesson-access.js';

/**
 * Assignment deadlines.
 *
 * An Assignment belongs to a course, but groups open lessons at different times, so a lesson's homework
 * deadline is per group: GroupLesson.dueAt. The effective deadline of an assignment for a student is
 *   assignment.dueDate (set by the teacher on the assignment itself, wins)
 *   ?? GroupLesson(student's group, assignment.lessonId).dueAt
 *   ?? none.
 * Student payloads return the effective value as `dueDate` (what the web / mobile already render) plus
 * `ownDueDate` (the assignment's own value) and `dueSource`; teacher payloads keep the raw assignment.dueDate.
 */

/** Asia/Baku is UTC+4 all year (no DST). */
const BAKU_OFFSET_MS = 4 * 60 * 60 * 1000;
/** Default deadline of an opened lesson: end of the Baku day, this many days after opening. */
export const LESSON_DUE_DAYS = 7;

/** 23:59:59 Asia/Baku of the Baku calendar day of `d` plus `plusDays`, as a UTC instant. */
export function endOfBakuDay(d: Date, plusDays = 0): Date {
  const b = new Date(d.getTime() + BAKU_OFFSET_MS);
  return new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate() + plusDays, 23, 59, 59) - BAKU_OFFSET_MS);
}

/** Deadline given to a lesson when it is opened for a group. */
export const defaultLessonDueAt = (openedAt: Date) => endOfBakuDay(openedAt, LESSON_DUE_DAYS);

type AssignmentLike = { dueDate: Date | null; lessonId: string | null; isOptional?: boolean };
type AccessLike = (Pick<StudentAccess, 'ordered'> & { selfPaced?: boolean }) | null | undefined;

/**
 * Effective deadline of an assignment for a student whose lesson access is `access`.
 * Self-paced groups have no deadlines at all (not even an assignment's own dueDate).
 */
export function effectiveDueDate(a: AssignmentLike, access: AccessLike): Date | null {
  if (access?.selfPaced) return null;
  if (a.dueDate) return a.dueDate;
  if (!a.lessonId || !access) return null;
  return access.ordered.find((r) => r.lessonId === a.lessonId)?.dueAt ?? null;
}

/** Not handed in (no submission / NOT_SUBMITTED) and the deadline has passed. */
export function isOverdue(due: Date | null, submissionStatus: string | null | undefined, now = new Date()) {
  return !!due && due < now && (!submissionStatus || submissionStatus === 'NOT_SUBMITTED');
}

/**
 * Student-facing deadline fields of an assignment: `dueDate` = effective deadline, `ownDueDate` = the
 * assignment's own dueDate, `dueSource` = where the deadline comes from, `isOverdue`.
 * An optional («Доп.») assignment keeps its deadline but is never overdue (it is not required work).
 */
export function studentDeadline(a: AssignmentLike, access: AccessLike, submissionStatus?: string | null, now = new Date()) {
  const due = effectiveDueDate(a, access);
  return {
    dueDate: due,
    ownDueDate: access?.selfPaced ? null : a.dueDate,
    dueSource: (!due ? null : a.dueDate && due === a.dueDate ? 'assignment' : 'group') as 'assignment' | 'group' | null,
    isOverdue: !a.isOptional && isOverdue(due, submissionStatus, now),
  };
}

/**
 * Opens lessons for a group: openedAt = now, and a deadline (end of the Baku day 7 days later) for every
 * lesson that has none yet or only a stale one in the past (a lesson closed and reopened later).
 * A deadline the teacher set in advance (still in the future) is kept. Closing a lesson keeps dueAt.
 */
export async function openGroupLessons(prisma: PrismaClient, groupId: string, lessonIds: string[], openedById: string, now = new Date()) {
  if (!lessonIds.length) return;
  const group = await prisma.group.findUnique({ where: { id: groupId }, select: { selfPaced: true } });
  if (group?.selfPaced) {
    // Self-paced group (admin override «open for everyone»): no deadline is ever set
    await prisma.groupLesson.updateMany({ where: { groupId, lessonId: { in: lessonIds } }, data: { openedAt: now, openedById } });
    return;
  }
  await prisma.$transaction([
    prisma.groupLesson.updateMany({
      where: { groupId, lessonId: { in: lessonIds } },
      data: { openedAt: now, openedById },
    }),
    prisma.groupLesson.updateMany({
      where: { groupId, lessonId: { in: lessonIds }, OR: [{ dueAt: null }, { dueAt: { lt: now } }] },
      data: { dueAt: defaultLessonDueAt(now) },
    }),
  ]);
}

/**
 * Teacher input for a lesson deadline: null / "" = no deadline; "YYYY-MM-DD" = 23:59:59 Baku of that day;
 * any other ISO date-time = that instant. Returns undefined when the value is invalid.
 */
export function parseDueInput(v: unknown): Date | null | undefined {
  if (v === null || v === '') return null;
  if (typeof v !== 'string' || v.length > 40) return undefined;
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  const d = day
    ? new Date(Date.UTC(+day[1], +day[2] - 1, +day[3], 23, 59, 59) - BAKU_OFFSET_MS)
    : new Date(v);
  if (Number.isNaN(d.getTime())) return undefined;
  // "2026-02-31" must not roll over into March
  if (day && new Date(d.getTime() + BAKU_OFFSET_MS).toISOString().slice(0, 10) !== v) return undefined;
  const y = d.getUTCFullYear();
  return y >= 2020 && y <= 2100 ? d : undefined;
}
