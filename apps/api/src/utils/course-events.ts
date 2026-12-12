import type { PrismaClient } from '@prisma/client';
import { notify } from './notify.js';
import { effectiveGroupId, enrollmentGroupSelect, syncGroupLessons } from './lesson-access.js';
import { NOT_SELF_PACED_ENROLLMENT } from './self-paced.js';

/**
 * Notification events of the LMS that have no single request behind them:
 * - lessons opened for a group → COURSE_UPDATE to the students of that group;
 * - assignment due within 24 h (effective per-group deadline) → ASSIGNMENT_DUE (hourly job, once per student and deadline).
 */

/**
 * Active, real (non-test) students whose lesson access follows `groupId` in `courseId`
 * (only members of that real group: students without a group are never notified about openings).
 */
export async function groupStudentIds(prisma: PrismaClient, courseId: string, groupId: string): Promise<string[]> {
  const rows = await prisma.studentCourse.findMany({
    where: {
      courseId,
      status: 'ACTIVE',
      student: { isActive: true, isTest: false },
      groupId,
      group: { courseId, isDefault: false },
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
      select: { studentId: true, ...enrollmentGroupSelect },
    }),
    prisma.lesson.findMany({ where: { courseId, isPublished: true }, select: { id: true } }),
  ]);
  const pub = new Set(published.map((l) => l.id));
  const groupOf = new Map(enrollments.map((e) => [e.studentId, effectiveGroupId(courseId, e.groupId, e.group?.courseId ?? null, e.group?.isDefault)]));
  const openByGroup = new Map<string, Set<string>>();
  for (const gid of new Set(groupOf.values())) {
    if (!gid) continue; // not in a group: nothing is open
    const rows = await syncGroupLessons(prisma, gid, courseId);
    openByGroup.set(gid, new Set(rows.filter((r) => r.openedAt && pub.has(r.lessonId)).map((r) => r.lessonId)));
  }
  for (const sid of studentIds) {
    const gid = groupOf.get(sid);
    out.set(sid, (gid && openByGroup.get(gid)) || new Set());
  }
  return out;
}

/** Active real students of the course (optionally of one group, never self-paced) who have not handed the assignment in. */
async function pendingStudents(prisma: PrismaClient, assignmentId: string, courseId: string, groupId?: string) {
  const [enrollments, handedIn] = await Promise.all([
    prisma.studentCourse.findMany({
      where: {
        courseId, status: 'ACTIVE', student: { isActive: true, isTest: false },
        ...(groupId ? { groupId } : {}),
        // self-paced groups have no deadlines and get no ASSIGNMENT_DUE
        AND: [NOT_SELF_PACED_ENROLLMENT],
      },
      select: { studentId: true },
    }),
    prisma.assignmentSubmission.findMany({
      where: { assignmentId, status: { in: ['SUBMITTED', 'LATE', 'GRADED'] } },
      select: { studentId: true },
    }),
  ]);
  const done = new Set(handedIn.map((s) => s.studentId));
  return enrollments.map((e) => e.studentId).filter((id) => !done.has(id));
}

/**
 * Claims (assignment, student, deadline) rows and sends ASSIGNMENT_DUE to the students claimed by this run.
 * INSERT … ON CONFLICT DO NOTHING RETURNING is atomic: parallel runs / several API processes never send twice.
 */
async function remindDue(
  prisma: PrismaClient,
  a: { id: string; courseId: string; title: string },
  dueAt: Date,
  studentIds: string[],
) {
  if (!studentIds.length) return 0;
  // ISO text cast to timestamp (without time zone) keeps the UTC wall time, independent of the session time zone
  const claimed = await prisma.$queryRaw<Array<{ studentId: string }>>`
    INSERT INTO "assignment_due_reminders" ("assignmentId", "studentId", "dueAt")
    SELECT ${a.id}, s, ${dueAt.toISOString()}::timestamp(3) FROM unnest(${studentIds}::text[]) AS s
    ON CONFLICT DO NOTHING
    RETURNING "studentId"`;
  if (!claimed.length) return 0;
  await notify(prisma, {
    recipients: claimed.map((c) => ({ userId: c.studentId, userType: 'student' })),
    type: 'ASSIGNMENT_DUE',
    title: 'Assignment Due Soon',
    message: `"${a.title}" is due within 24 hours (${dueAt.toISOString().slice(0, 16).replace('T', ' ')} UTC)`,
    link: `/lms/student/courses/${a.courseId}/assignments?assignment=${a.id}`,
    push: { key: 'ASSIGNMENT_DUE', params: { title: a.title } },
  });
  return claimed.length;
}

/**
 * ASSIGNMENT_DUE for active assignments whose EFFECTIVE deadline (utils/deadlines.ts) is within the next 24 h,
 * to the enrolled students who see the assignment and have not handed it in (a RETURNED submission counts as
 * not handed in):
 *  a) assignment.dueDate within 24 h → every student who sees it (lesson assignments: group has the lesson open);
 *  b) lesson assignments without their own dueDate → students of each group whose GroupLesson.dueAt is within
 *     24 h (the lesson is open for that group).
 * Deduplicated per (assignment, student, deadline) in assignment_due_reminders: restarts and parallel runs send
 * nothing twice; a moved deadline is a new deadline and is reminded again.
 */
export async function runAssignmentDueJob(prisma: PrismaClient, now: Date = new Date()) {
  const end = new Date(now.getTime() + DUE_WINDOW_MS);
  let notified = 0;

  const own = await prisma.assignment.findMany({
    where: { isActive: true, isOptional: false, dueDate: { gt: now, lte: end } },
    select: { id: true, courseId: true, title: true, lessonId: true, dueDate: true, dueNotifiedFor: true },
  });
  for (const a of own) {
    // reminded by the previous per-assignment claim (before per-student reminders existed)
    if (!a.dueDate || a.dueNotifiedFor?.getTime() === a.dueDate.getTime()) continue;
    const pending = await pendingStudents(prisma, a.id, a.courseId);
    // an assignment of a lesson is visible only to students whose group has the lesson open
    const open = a.lessonId ? await openLessonsByStudent(prisma, a.courseId, pending) : null;
    const recipients = open ? pending.filter((id) => open.get(id)?.has(a.lessonId!)) : pending;
    notified += await remindDue(prisma, a, a.dueDate, recipients);
  }

  const groupDeadlines = await prisma.groupLesson.findMany({
    where: { dueAt: { gt: now, lte: end }, openedAt: { not: null }, group: { isDefault: false, selfPaced: false }, lesson: { isPublished: true } },
    select: {
      groupId: true, dueAt: true,
      group: { select: { courseId: true } },
      lesson: { select: { assignments: { where: { isActive: true, isOptional: false, dueDate: null }, select: { id: true, courseId: true, title: true } } } },
    },
  });
  for (const gl of groupDeadlines) {
    for (const a of gl.lesson.assignments) {
      if (a.courseId !== gl.group.courseId) continue;
      const recipients = await pendingStudents(prisma, a.id, a.courseId, gl.groupId);
      notified += await remindDue(prisma, a, gl.dueAt!, recipients);
    }
  }
  return notified;
}
