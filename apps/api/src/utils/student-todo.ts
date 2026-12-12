import type { PrismaClient } from '@prisma/client';
import { assignmentOpen, lessonNumbers, studentAccess, type StudentAccess } from './lesson-access.js';
import { effectiveDueDate, isOverdue } from './deadlines.js';
import { DONE_ATTEMPT } from './student-progress.js';
import { DEFAULT_PASS } from './ceo-activity.js';

/**
 * «Сделать сейчас» (GET /api/student/todo): what the student should do next, across the ACTIVE enrollments.
 *
 * - Required (not optional «Доп.») active assignments the student can see (lesson opened for the group, or no
 *   lesson) that are not handed in: no submission / NOT_SUBMITTED, or RETURNED for revision.
 * - Quizzes of lessons opened for the group (active, published, not PRACTICE, with questions) that the student
 *   has not passed yet (best finished attempt < passing score) and still can attempt (maxAttempts 0 = unlimited).
 * Access follows studentAccess() (test students see everything of their courses, students without a group see
 * nothing gated). Order: overdue first, then the nearest effective deadline, then the group's lesson order
 * (assignments before the quiz of the same lesson). `limit` items are returned, `total` counts all.
 */

export interface TodoItem {
  type: 'assignment' | 'quiz';
  id: string;
  title: string;
  course: { id: string; titleAz: string; titleRu: string; titleEn: string };
  lesson: { id: string; titleAz: string; titleRu: string; titleEn: string; number: string | null } | null;
  /** effective deadline (assignments only) */
  dueDate: Date | null;
  isOverdue: boolean;
  /** assignment: NOT_SUBMITTED | RETURNED; quiz: NOT_STARTED | FAILED */
  status: string;
  /** web deep link (the existing single assignment / quiz link) */
  href: string;
}

type Sortable = TodoItem & { pos: number; courseIdx: number; createdAt: Date };

export async function studentTodo(prisma: PrismaClient, studentId: string, opts: { now?: Date; limit?: number } = {}) {
  const now = opts.now ?? new Date();
  const limit = opts.limit ?? 5;
  const enrollments = await prisma.studentCourse.findMany({
    where: { studentId, status: 'ACTIVE' },
    select: { courseId: true, startDate: true, course: { select: { id: true, titleAz: true, titleRu: true, titleEn: true } } },
  });
  // Course order as on «Мои задания»: enrollment start, then title
  enrollments.sort((x, y) => (x.startDate?.getTime() ?? 0) - (y.startDate?.getTime() ?? 0)
    || x.course.titleAz.localeCompare(y.course.titleAz));
  if (!enrollments.length) return { items: [] as TodoItem[], total: 0 };
  const courseIds = enrollments.map((e) => e.courseId);

  const [assignments, quizzes] = await Promise.all([
    prisma.assignment.findMany({
      where: { courseId: { in: courseIds }, isActive: true, isOptional: false },
      select: {
        id: true, title: true, courseId: true, lessonId: true, dueDate: true, createdAt: true,
        lesson: { select: { id: true, titleAz: true, titleRu: true, titleEn: true } },
        submissions: { where: { studentId }, select: { status: true } },
      },
    }),
    prisma.quiz.findMany({
      where: {
        courseId: { in: courseIds }, isActive: true, isPublished: true, lessonId: { not: null },
        kind: { not: 'PRACTICE' }, questions: { some: {} },
      },
      select: {
        id: true, title: true, courseId: true, lessonId: true, passingScore: true, maxAttempts: true, createdAt: true,
        lesson: { select: { id: true, titleAz: true, titleRu: true, titleEn: true } },
        attempts: { where: { studentId }, select: { status: true, score: true } },
      },
    }),
  ]);

  const out: Sortable[] = [];
  for (const [courseIdx, e] of enrollments.entries()) {
    const own = assignments.filter((a) => a.courseId === e.courseId);
    const ownQuizzes = quizzes.filter((q) => q.courseId === e.courseId);
    if (!own.length && !ownQuizzes.length) continue;
    const [access, numbers] = await Promise.all([studentAccess(prisma, studentId, e.courseId), lessonNumbers(prisma, e.courseId)]);
    const pos = new Map(access.ordered.map((r, i) => [r.lessonId, i]));
    const lessonOf = (l: { id: string; titleAz: string; titleRu: string; titleEn: string } | null) =>
      (l ? { ...l, number: numbers.get(l.id) ?? null } : null);
    const posOf = (lessonId: string | null) => (lessonId && pos.has(lessonId) ? pos.get(lessonId)! : Number.MAX_SAFE_INTEGER);

    for (const a of own) {
      if (!assignmentOpen(a, access)) continue;
      const status = a.submissions[0]?.status ?? 'NOT_SUBMITTED';
      if (status !== 'NOT_SUBMITTED' && status !== 'RETURNED') continue;
      const due = effectiveDueDate(a, access);
      out.push({
        type: 'assignment', id: a.id, title: a.title, course: e.course, lesson: lessonOf(a.lesson),
        dueDate: due, isOverdue: isOverdue(due, status, now), status,
        href: `/lms/student/courses/${e.courseId}/assignments?assignment=${a.id}`,
        pos: posOf(a.lessonId), courseIdx, createdAt: a.createdAt,
      });
    }
    for (const q of ownQuizzes) {
      if (!quizOpenForTodo(q, access)) continue;
      const finished = q.attempts.filter((t) => (DONE_ATTEMPT as readonly string[]).includes(t.status));
      const best = finished.reduce<number | null>((m, t) => (t.score === null ? m : Math.max(m ?? 0, t.score)), null);
      if (best !== null && best >= (q.passingScore || DEFAULT_PASS)) continue;
      // no attempts left (an unfinished attempt can still be continued)
      const inProgress = q.attempts.some((t) => t.status === 'IN_PROGRESS');
      if (q.maxAttempts > 0 && finished.length >= q.maxAttempts && !inProgress) continue;
      out.push({
        type: 'quiz', id: q.id, title: q.title, course: e.course, lesson: lessonOf(q.lesson),
        dueDate: null, isOverdue: false, status: finished.length ? 'FAILED' : 'NOT_STARTED',
        href: `/lms/student/courses/${e.courseId}/quizzes?quiz=${q.id}`,
        pos: posOf(q.lessonId), courseIdx, createdAt: q.createdAt,
      });
    }
  }

  const dueKey = (x: Sortable) => x.dueDate?.getTime() ?? Number.MAX_SAFE_INTEGER;
  out.sort((x, y) => Number(y.isOverdue) - Number(x.isOverdue)
    || dueKey(x) - dueKey(y)
    || x.pos - y.pos
    || x.courseIdx - y.courseIdx
    || (x.type === y.type ? 0 : x.type === 'assignment' ? -1 : 1)
    || x.createdAt.getTime() - y.createdAt.getTime());
  return {
    items: out.slice(0, limit).map(({ pos: _p, courseIdx: _c, createdAt: _d, ...item }) => item as TodoItem),
    total: out.length,
  };
}

/** A lesson quiz is open when its lesson is opened for the student's group (lesson-access.ts quizOpen). */
const quizOpenForTodo = (q: { lessonId: string | null }, access: StudentAccess) => !!q.lessonId && access.openIds.has(q.lessonId);
