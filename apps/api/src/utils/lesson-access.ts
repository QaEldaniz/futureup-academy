import { PrismaClient, Prisma } from '@prisma/client';

/**
 * Per-group lesson order and access ("the teacher opens lessons for the group").
 *
 * - A student follows their group in the course (StudentCourse.groupId, per enrollment); otherwise
 *   (no group, or a group of another course) the course "default" group, managed by the course teacher.
 * - GroupLesson rows are created lazily: position = Lesson.order of the course, closed (openedAt = null).
 *   New lessons are appended at the end, deleted lessons disappear by cascade.
 * - A student sees a lesson only when it is published AND opened for their group.
 *
 * Quizzes:
 * - a quiz linked to a lesson (any kind) follows the lesson;
 * - EXAM without a lesson: closed until the teacher opens it for the group (GroupQuizAccess);
 * - PRACTICE logic/interview and LESSON quizzes without a lesson: always open;
 * - PRACTICE "materials" (module trainer): open, but draws only questions whose sourceLessonId is
 *   opened for the group (questions without sourceLessonId are always allowed).
 */

export const DEFAULT_GROUP_NAME = 'Весь курс (по умолчанию)';
export const defaultGroupId = (courseId: string) => `default-${courseId}`;

const LESSON_CODE_RE = /<!-- qa-import:([^ ]+) -->/;

/** Lesson numbers ("2.1") from the import marker in teacherGuide; fallback = position in course order. */
export async function lessonNumbers(prisma: PrismaClient, courseId: string): Promise<Map<string, string>> {
  const rows = await prisma.$queryRaw<Array<{ id: string; code: string | null }>>(
    Prisma.sql`SELECT id, substring("teacherGuide" from ${LESSON_CODE_RE.source}) AS code
               FROM lessons WHERE "courseId" = ${courseId} ORDER BY "order" ASC, "createdAt" ASC`,
  );
  return new Map(rows.map((r, i) => [r.id, r.code || String(i + 1)]));
}

/** The course default group (created on first use). */
export async function ensureDefaultGroup(prisma: PrismaClient, courseId: string) {
  const id = defaultGroupId(courseId);
  return prisma.group.upsert({
    where: { id },
    create: { id, courseId, name: DEFAULT_GROUP_NAME, isDefault: true },
    update: {},
  });
}

/**
 * Group whose lesson access applies to this student in this course: StudentCourse.groupId when it is
 * a group of this course, otherwise the course default group. (Legacy Student.groupId is not used.)
 */
export async function studentGroupId(prisma: PrismaClient, studentId: string, courseId: string): Promise<string> {
  const sc = await prisma.studentCourse.findUnique({
    where: { studentId_courseId: { studentId, courseId } },
    select: { group: { select: { id: true, courseId: true } } },
  });
  if (sc?.group && sc.group.courseId === courseId) return sc.group.id;
  return (await ensureDefaultGroup(prisma, courseId)).id;
}

/** Effective group id of an enrollment row (null/foreign group -> default group id of the course). */
export function effectiveGroupId(courseId: string, groupId: string | null, groupCourseId?: string | null) {
  return groupId && (groupCourseId === undefined || groupCourseId === courseId) ? groupId : defaultGroupId(courseId);
}

export interface GroupLessonRow {
  lessonId: string;
  position: number;
  openedAt: Date | null;
  openedById: string | null;
}

/**
 * Makes sure every lesson of the course has a GroupLesson row for the group and returns the rows
 * in group order. Missing lessons are appended in course order.
 */
export async function syncGroupLessons(prisma: PrismaClient, groupId: string, courseId: string): Promise<GroupLessonRow[]> {
  const [lessons, rows] = await Promise.all([
    prisma.lesson.findMany({
      where: { courseId },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      select: { id: true },
    }),
    prisma.groupLesson.findMany({ where: { groupId } }),
  ]);
  const have = new Set(rows.map((r) => r.lessonId));
  const missing = lessons.filter((l) => !have.has(l.id));
  if (missing.length) {
    let pos = rows.reduce((m, r) => Math.max(m, r.position), 0);
    await prisma.groupLesson.createMany({
      data: missing.map((l) => ({ groupId, lessonId: l.id, position: ++pos })),
      skipDuplicates: true,
    });
    return syncGroupLessons(prisma, groupId, courseId);
  }
  const courseIdx = new Map(lessons.map((l, i) => [l.id, i]));
  return rows
    .filter((r) => courseIdx.has(r.lessonId))
    .sort((a, b) => a.position - b.position || courseIdx.get(a.lessonId)! - courseIdx.get(b.lessonId)!)
    .map((r) => ({ lessonId: r.lessonId, position: r.position, openedAt: r.openedAt, openedById: r.openedById }));
}

export interface StudentAccess {
  groupId: string;
  /** Published lessons in group order. */
  ordered: Array<GroupLessonRow & { open: boolean }>;
  /** Published lessons opened for the group. */
  openIds: Set<string>;
  /** EXAM quizzes (without lesson) opened for the group. */
  openQuizIds: Set<string>;
}

export async function studentAccess(prisma: PrismaClient, studentId: string, courseId: string): Promise<StudentAccess> {
  const groupId = await studentGroupId(prisma, studentId, courseId);
  const [rows, published, quizAccess] = await Promise.all([
    syncGroupLessons(prisma, groupId, courseId),
    prisma.lesson.findMany({ where: { courseId, isPublished: true }, select: { id: true } }),
    prisma.groupQuizAccess.findMany({ where: { groupId, openedAt: { not: null } }, select: { quizId: true } }),
  ]);
  const pub = new Set(published.map((l) => l.id));
  const ordered = rows.filter((r) => pub.has(r.lessonId)).map((r) => ({ ...r, open: !!r.openedAt }));
  return {
    groupId,
    ordered,
    openIds: new Set(ordered.filter((r) => r.open).map((r) => r.lessonId)),
    openQuizIds: new Set(quizAccess.map((q) => q.quizId)),
  };
}

/** Is a lesson of the course visible to the student (published + opened for their group)? */
export async function isLessonOpenForStudent(prisma: PrismaClient, studentId: string, courseId: string, lessonId: string) {
  const access = await studentAccess(prisma, studentId, courseId);
  return access.openIds.has(lessonId);
}

type QuizLike = { id: string; kind: string; category: string | null; lessonId: string | null };

/** Can the student see/start this quiz (questions of module trainers are filtered separately)? */
export function quizOpen(q: QuizLike, access: StudentAccess): boolean {
  if (q.lessonId) return access.openIds.has(q.lessonId);
  if (q.kind === 'EXAM') return access.openQuizIds.has(q.id);
  return true;
}

/** Module trainer: draws only questions of lessons opened for the group. */
export const isTrainer = (q: { kind: string; category: string | null }) => q.kind === 'PRACTICE' && q.category === 'materials';

export function trainerQuestionAllowed(question: { sourceLessonId: string | null }, access: StudentAccess) {
  return !question.sourceLessonId || access.openIds.has(question.sourceLessonId);
}

/** Assignment linked to a lesson is visible only when the lesson is open. */
export function assignmentOpen(a: { lessonId: string | null }, access: StudentAccess) {
  return !a.lessonId || access.openIds.has(a.lessonId);
}

/** Access for several courses at once (lists across all enrolled courses). */
export async function studentAccessMap(prisma: PrismaClient, studentId: string, courseIds: string[]) {
  const out = new Map<string, StudentAccess>();
  for (const cid of [...new Set(courseIds)]) out.set(cid, await studentAccess(prisma, studentId, cid));
  return out;
}

export interface GroupProgress {
  /** completed / open, 0..100 (0 when nothing is open yet). */
  percentage: number;
  /** Completed lessons among the lessons opened for the group. */
  completed: number;
  /** Published lessons opened for the group. */
  open: number;
  /** Published lessons of the course. */
  total: number;
}

/** Course progress of one student = completed lessons among lessons opened for their group. */
export async function progressFromAccess(prisma: PrismaClient, studentId: string, access: StudentAccess): Promise<GroupProgress> {
  const open = access.openIds.size;
  const completed = open
    ? await prisma.lessonProgress.count({ where: { studentId, lessonId: { in: [...access.openIds] }, status: 'COMPLETED' } })
    : 0;
  return { percentage: open ? Math.round((completed / open) * 100) : 0, completed, open, total: access.ordered.length };
}

export async function studentProgress(prisma: PrismaClient, studentId: string, courseId: string): Promise<GroupProgress> {
  return progressFromAccess(prisma, studentId, await studentAccess(prisma, studentId, courseId));
}

/** Group-based progress of many students of one course (teacher lists): few queries, one sync per group. */
export async function courseProgressMap(prisma: PrismaClient, courseId: string, studentIds: string[]) {
  const out = new Map<string, GroupProgress & { groupId: string }>();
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
  const allOpen = [...new Set([...openByGroup.values()].flatMap((s) => [...s]))];
  const done = allOpen.length
    ? await prisma.lessonProgress.findMany({
        where: { studentId: { in: studentIds }, lessonId: { in: allOpen }, status: 'COMPLETED' },
        select: { studentId: true, lessonId: true },
      })
    : [];
  for (const sid of studentIds) {
    const gid = groupOf.get(sid) ?? defaultGroupId(courseId);
    const openSet = openByGroup.get(gid) ?? new Set<string>();
    const completed = done.filter((d) => d.studentId === sid && openSet.has(d.lessonId)).length;
    out.set(sid, {
      groupId: gid,
      percentage: openSet.size ? Math.round((completed / openSet.size) * 100) : 0,
      completed, open: openSet.size, total: pub.size,
    });
  }
  return out;
}

export const LOCKED_MESSAGE = 'This lesson has not been opened by the teacher yet';
