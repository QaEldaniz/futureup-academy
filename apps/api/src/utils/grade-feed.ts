import type { PrismaClient, Prisma } from '@prisma/client';
import { REAL_STUDENT } from './lesson-access.js';

/**
 * Unified "grades" feed: manual Grade rows + finished quiz attempts + graded assignment
 * submissions. Quiz/assignment results are derived on read (no Grade rows are written), so
 * retakes never create duplicates — only the best attempt per quiz is shown.
 *
 * Every item has the Grade-row shape the LMS pages already render (value / maxValue / type /
 * course / lesson / teacher / comment / createdAt) plus `source` and `title`.
 */

export type GradeSource = 'GRADE' | 'QUIZ' | 'ASSIGNMENT';

const titleSel = { id: true, titleAz: true, titleRu: true, titleEn: true } as const;
const teacherSel = { id: true, nameAz: true, nameRu: true, nameEn: true } as const;
const studentSel = { id: true, name: true, email: true, photo: true } as const;

const FINISHED_ATTEMPT = ['COMPLETED', 'GRADED', 'TIMED_OUT'] as const;

/** GradeType filter → which derived sources can match it. */
function sourcesForType(type?: string): { quizKinds: ('LESSON' | 'EXAM')[]; assignments: boolean } {
  if (!type) return { quizKinds: ['LESSON', 'EXAM'], assignments: true };
  if (type === 'QUIZ') return { quizKinds: ['LESSON'], assignments: false };
  if (type === 'EXAM') return { quizKinds: ['EXAM'], assignments: false };
  if (type === 'ASSIGNMENT') return { quizKinds: [], assignments: true };
  return { quizKinds: [], assignments: false };
}

export async function gradeFeed(
  prisma: PrismaClient,
  opts: {
    /** One student (student / parent views)… */
    studentId?: string;
    /** …or every real (non-test) student of a course (teacher view). */
    courseId?: string;
    type?: string;
    includeStudent?: boolean;
    /** Teacher view of a course: leave out students of self-paced groups of that course. */
    hideSelfPaced?: boolean;
  },
) {
  const { studentId, courseId, type, includeStudent, hideSelfPaced } = opts;
  const studentFilter: { studentId?: string; student?: Prisma.StudentWhereInput } = studentId
    ? { studentId }
    : { student: REAL_STUDENT };
  if (hideSelfPaced && courseId) {
    studentFilter.student = { ...(studentFilter.student || {}), courses: { none: { courseId, group: { selfPaced: true } } } };
  }
  const { quizKinds, assignments } = sourcesForType(type);

  const [grades, attempts, submissions] = await Promise.all([
    prisma.grade.findMany({
      where: { ...studentFilter, ...(courseId ? { courseId } : {}), ...(type ? { type: type as any } : {}) },
      include: {
        course: { select: titleSel },
        lesson: { select: titleSel },
        teacher: { select: teacherSel },
        ...(includeStudent ? { student: { select: studentSel } } : {}),
      },
    }),
    quizKinds.length
      ? prisma.quizAttempt.findMany({
          where: {
            ...studentFilter,
            status: { in: [...FINISHED_ATTEMPT] },
            score: { not: null }, // null = waiting for manual grading
            quiz: { kind: { in: quizKinds }, ...(courseId ? { courseId } : {}) },
          },
          select: {
            id: true, studentId: true, score: true, completedAt: true, updatedAt: true,
            quiz: {
              select: {
                id: true, title: true, kind: true,
                course: { select: titleSel },
                lesson: { select: titleSel },
                teacher: { select: teacherSel },
              },
            },
            ...(includeStudent ? { student: { select: studentSel } } : {}),
          },
        })
      : Promise.resolve([]),
    assignments
      ? prisma.assignmentSubmission.findMany({
          where: {
            ...studentFilter,
            grade: { not: null },
            ...(courseId ? { assignment: { courseId } } : {}),
          },
          select: {
            id: true, studentId: true, grade: true, feedback: true, gradedAt: true, updatedAt: true,
            assignment: {
              select: {
                id: true, title: true, maxScore: true,
                course: { select: titleSel },
                lesson: { select: titleSel },
                teacher: { select: teacherSel },
              },
            },
            ...(includeStudent ? { student: { select: studentSel } } : {}),
          },
        })
      : Promise.resolve([]),
  ]);

  // Best attempt per (student, quiz); ties → the most recent one.
  const best = new Map<string, (typeof attempts)[number]>();
  for (const a of attempts) {
    const key = `${a.studentId}:${a.quiz.id}`;
    const cur = best.get(key);
    const aDate = (a.completedAt || a.updatedAt).getTime();
    if (
      !cur ||
      (a.score ?? 0) > (cur.score ?? 0) ||
      ((a.score ?? 0) === (cur.score ?? 0) && aDate > (cur.completedAt || cur.updatedAt).getTime())
    ) {
      best.set(key, a);
    }
  }

  const items = [
    ...grades.map((g) => ({ ...g, source: 'GRADE' as GradeSource, title: null as string | null })),
    ...[...best.values()].map((a) => ({
      id: `quiz:${a.id}`,
      source: 'QUIZ' as GradeSource,
      studentId: a.studentId,
      courseId: a.quiz.course.id,
      lessonId: a.quiz.lesson?.id ?? null,
      teacherId: a.quiz.teacher?.id ?? null,
      type: a.quiz.kind === 'EXAM' ? 'EXAM' : 'QUIZ',
      title: a.quiz.title,
      value: Math.round((a.score ?? 0) * 10) / 10,
      maxValue: 100,
      comment: null as string | null,
      course: a.quiz.course,
      lesson: a.quiz.lesson,
      teacher: a.quiz.teacher,
      ...('student' in a ? { student: (a as any).student } : {}),
      createdAt: a.completedAt || a.updatedAt,
      updatedAt: a.updatedAt,
    })),
    ...submissions.map((s) => ({
      id: `assignment:${s.id}`,
      source: 'ASSIGNMENT' as GradeSource,
      studentId: s.studentId,
      courseId: s.assignment.course.id,
      lessonId: s.assignment.lesson?.id ?? null,
      teacherId: s.assignment.teacher?.id ?? null,
      type: 'ASSIGNMENT',
      title: s.assignment.title,
      value: s.grade as number,
      maxValue: s.assignment.maxScore || 100,
      comment: s.feedback,
      course: s.assignment.course,
      lesson: s.assignment.lesson,
      teacher: s.assignment.teacher,
      ...('student' in s ? { student: (s as any).student } : {}),
      createdAt: s.gradedAt || s.updatedAt,
      updatedAt: s.updatedAt,
    })),
  ];

  items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return items;
}

export function gradeAverage(items: Array<{ value: number; maxValue: number }>): number {
  const valid = items.filter((g) => g.maxValue > 0);
  return valid.length > 0
    ? Math.round((valid.reduce((sum, g) => sum + (g.value / g.maxValue) * 100, 0) / valid.length) * 10) / 10
    : 0;
}
