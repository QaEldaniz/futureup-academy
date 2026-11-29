import type { PrismaClient } from '@prisma/client';
import { notify } from './notify.js';
import { defaultGroupId, effectiveGroupId, ensureDefaultGroup, syncGroupLessons } from './lesson-access.js';

/**
 * Notification events of the LMS that have no single request behind them:
 * - lessons opened for a group → COURSE_UPDATE to the students of that group;
 * - assignment due within 24 h → ASSIGNMENT_DUE (hourly job, once per deadline).
 */

/** Active, real (non-test) students whose lesson access follows `groupId` in `courseId`. */
export async function groupStudentIds(prisma: PrismaClient, courseId: string, groupId: string): Promise<string[]> {
  const isDefault = groupId === defaultGroupId(courseId);
  const rows = await prisma.studentCourse.findMany({
    where: {
      courseId,
      status: 'ACTIVE',
      student: { isActive: true, isTest: false },
      ...(isDefault
        ? { OR: [{ groupId: null }, { groupId }, { group: { courseId: { not: courseId } } }] }
        : { groupId }),
    },
    select: { studentId: true },
  });
  return rows.map((r) => r.studentId);
}

/** COURSE_UPDATE for lessons just opened for a group (published lessons only). */
export async function notifyLessonsOpened(prisma: PrismaClient, courseId: string, groupId: string, lessonIds: string[]) {
  if (!lessonIds.length) return [];
  const lessons = await prisma.lesson.findMany({
    where: { id: { in: lessonIds }, courseId, isPublished: true },
    orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, titleAz: true, titleRu: true, titleEn: true },
  });
  if (!lessons.length) return [];
  const studentIds = await groupStudentIds(prisma, courseId, groupId);
  if (!studentIds.length) return [];

  const one = lessons.length === 1 ? lessons[0] : null;
  const link = one ? `/lms/student/courses/${courseId}/lessons/${one.id}` : `/lms/student/courses/${courseId}`;
  const lessonParam = one
    ? { az: one.titleAz, ru: one.titleRu, en: one.titleEn }
    : { az: `${lessons.length} yeni dərs`, ru: `Новых уроков: ${lessons.length}`, en: `${lessons.length} new lessons` };
  return notify(prisma, {
    recipients: studentIds.map((id) => ({ userId: id, userType: 'student' })),
    type: 'COURSE_UPDATE',
    title: one ? 'New Lesson Opened' : 'New Lessons Opened',
    message: one ? `Lesson "${one.titleEn}" is now open` : `${lessons.length} new lessons are now open`,
    link,
    push: { key: 'LESSON_OPENED', params: { lesson: lessonParam } },
  });
}

export const DUE_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Published lessons opened for each student's group in one course — one group sync per group instead of
 * one studentAccess() per student. For real (non-test) students only (test students see everything).
 */
export async function openLessonsByStudent(prisma: PrismaClient, courseId: string, studentIds: string[]) {
  const out = new Map<string, Set<string>>();
  if (!studentIds.length) return out;
  const [enrollments, published] = await Promise.all([
    prisma.studentCourse.findMany({
      where: { courseId, studentId: { in: studentIds } },
      select: { studentId: true, groupId: true, group: { select: { courseId: true } } },
    }),
    prisma.lesson.findMany({ where: { courseId, isPublished: true }, select: { id: true } }),
  ]);
  const pub = new Set(published.map((l) => l.id));
  await ensureDefaultGroup(prisma, courseId);
  const groupOf = new Map(enrollments.map((e) => [e.studentId, effectiveGroupId(courseId, e.groupId, e.group?.courseId ?? null)]));
  const openByGroup = new Map<string, Set<string>>();
  for (const gid of new Set(groupOf.values())) {
    const rows = await syncGroupLessons(prisma, gid, courseId);
    openByGroup.set(gid, new Set(rows.filter((r) => r.openedAt && pub.has(r.lessonId)).map((r) => r.lessonId)));
  }
  for (const sid of studentIds) out.set(sid, openByGroup.get(groupOf.get(sid) ?? defaultGroupId(courseId)) ?? new Set());
  return out;
}

/**
 * ASSIGNMENT_DUE for active assignments due within the next 24 h, to the enrolled students who see the
 * assignment and have not handed it in (a RETURNED submission counts as not handed in).
 * Idempotent across restarts and several API processes: an assignment is claimed by setting
 * dueNotifiedFor = dueDate in one conditional update; a moved deadline is reminded again.
 */
export async function runAssignmentDueJob(prisma: PrismaClient, now: Date = new Date()) {
  const candidates = await prisma.assignment.findMany({
    where: { isActive: true, dueDate: { gt: now, lte: new Date(now.getTime() + DUE_WINDOW_MS) } },
    select: { id: true, courseId: true, title: true, lessonId: true, dueDate: true, dueNotifiedFor: true },
  });
  let notified = 0;
  for (const a of candidates) {
    if (!a.dueDate || a.dueNotifiedFor?.getTime() === a.dueDate.getTime()) continue;
    const claim = await prisma.assignment.updateMany({
      where: { id: a.id, dueDate: a.dueDate, OR: [{ dueNotifiedFor: null }, { dueNotifiedFor: { not: a.dueDate } }] },
      data: { dueNotifiedFor: a.dueDate },
    });
    if (claim.count !== 1) continue; // another process got it

    const [enrollments, handedIn] = await Promise.all([
      prisma.studentCourse.findMany({
        where: { courseId: a.courseId, status: 'ACTIVE', student: { isActive: true, isTest: false } },
        select: { studentId: true },
      }),
      prisma.assignmentSubmission.findMany({
        where: { assignmentId: a.id, status: { in: ['SUBMITTED', 'LATE', 'GRADED'] } },
        select: { studentId: true },
      }),
    ]);
    const done = new Set(handedIn.map((s) => s.studentId));
    const pending = enrollments.map((e) => e.studentId).filter((id) => !done.has(id));
    // an assignment of a lesson is visible only to students whose group has the lesson open
    const open = a.lessonId ? await openLessonsByStudent(prisma, a.courseId, pending) : null;
    const recipients = open ? pending.filter((id) => open.get(id)?.has(a.lessonId!)) : pending;
    if (!recipients.length) continue;
    await notify(prisma, {
      recipients: recipients.map((id) => ({ userId: id, userType: 'student' })),
      type: 'ASSIGNMENT_DUE',
      title: 'Assignment Due Soon',
      message: `"${a.title}" is due within 24 hours (${a.dueDate.toISOString().slice(0, 16).replace('T', ' ')} UTC)`,
      link: `/lms/student/courses/${a.courseId}/assignments?assignment=${a.id}`,
      push: { key: 'ASSIGNMENT_DUE', params: { title: a.title } },
    });
    notified += recipients.length;
  }
  return notified;
}
