import { PrismaClient, Prisma } from '@prisma/client';
import { selfPacedAccess, notifySelfPacedAdvance } from './self-paced.js';

/**
 * Per-group lesson order and access ("the teacher opens lessons for the group").
 *
 * - A student follows their group in the course (StudentCourse.groupId, per enrollment). There is NO default
 *   group: a real student without a (non-legacy) group of the course sees no lesson, no lesson-linked
 *   quiz/assignment and no module exam until the school puts them into a group (StudentAccess.noGroup).
 *   Legacy rows with Group.isDefault = true are ignored everywhere (never created, never listed).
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

const LESSON_CODE_RE = /<!-- qa-import:([^ ]+) -->/;

/** Lesson numbers ("2.1") from the import marker in teacherGuide; fallback = position in course order. */
export async function lessonNumbers(prisma: PrismaClient, courseId: string): Promise<Map<string, string>> {
  const rows = await prisma.$queryRaw<Array<{ id: string; code: string | null }>>(
    Prisma.sql`SELECT id, substring("teacherGuide" from ${LESSON_CODE_RE.source}) AS code
               FROM lessons WHERE "courseId" = ${courseId} ORDER BY "order" ASC, "createdAt" ASC`,
  );
  return new Map(rows.map((r, i) => [r.id, r.code || String(i + 1)]));
}

/**
 * Group whose lesson access applies to this student in this course: StudentCourse.groupId when it is
 * a real (non-default) group of this course, otherwise null = the student is not in a group.
 * (Legacy Student.groupId is not used.)
 */
export async function studentGroupId(prisma: PrismaClient, studentId: string, courseId: string): Promise<string | null> {
  const sc = await prisma.studentCourse.findUnique({
    where: { studentId_courseId: { studentId, courseId } },
    select: { group: { select: { id: true, courseId: true, isDefault: true } } },
  });
  return sc?.group && sc.group.courseId === courseId && !sc.group.isDefault ? sc.group.id : null;
}

/**
 * Effective group id of an enrollment row: the group when it is a real group of this course,
 * null otherwise (no group, a group of another course, or a legacy default group).
 * `groupCourseId` / `groupIsDefault` undefined = not checked by the caller.
 */
export function effectiveGroupId(courseId: string, groupId: string | null, groupCourseId?: string | null, groupIsDefault?: boolean | null): string | null {
  if (!groupId) return null;
  if (groupCourseId !== undefined && groupCourseId !== courseId) return null;
  if (groupIsDefault) return null;
  return groupId;
}

/** Prisma select of an enrollment's group for effectiveGroupId(). */
export const enrollmentGroupSelect = { groupId: true, group: { select: { courseId: true, isDefault: true } } } as const;

export interface GroupLessonRow {
  lessonId: string;
  position: number;
  openedAt: Date | null;
  openedById: string | null;
  /** Per-group deadline of the lesson's assignments (see utils/deadlines.ts). */
  dueAt: Date | null;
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
    .map((r) => ({ lessonId: r.lessonId, position: r.position, openedAt: r.openedAt, openedById: r.openedById, dueAt: r.dueAt }));
}

export interface StudentAccess {
  /** Real group of the student in the course; null = not in a group. */
  groupId: string | null;
  /** Real (non-test) student without a group: nothing gated by group opening is open. */
  noGroup: boolean;
  /** Published lessons in group order. */
  ordered: Array<GroupLessonRow & { open: boolean }>;
  /** Published lessons opened for the group. */
  openIds: Set<string>;
  /** EXAM quizzes (without lesson) opened for the group. */
  openQuizIds: Set<string>;
  /**
   * Self-paced group (Group.selfPaced, utils/self-paced.ts): lessons / exams are unlocked per student by
   * their own progress, there are no deadlines (effectiveDueDate() = null) and progress counts all lessons.
   */
  selfPaced?: boolean;
}

/**
 * Test students (Student.isTest): the school's own account for trying the LMS as a student.
 * Everything of their enrolled courses is open (all published lessons in course order, all module exams,
 * trainers draw from all lessons). They are excluded from every statistic / list shown to staff:
 * use REAL_STUDENT in `student` where-filters (or `student: REAL_STUDENT` on relations).
 */
export const REAL_STUDENT = { isTest: false } as const;

/** Where-filter for rows that belong to a real (non-test) student via a `student` relation. */
export const realStudentRel = { student: { isTest: false } } as const;

export async function isTestStudent(prisma: PrismaClient, studentId: string): Promise<boolean> {
  const s = await prisma.student.findUnique({ where: { id: studentId }, select: { isTest: true } });
  return !!s?.isTest;
}

const testSyncAt = new Map<string, number>();
const TEST_SYNC_EVERY_MS = 60_000;

/**
 * Test student: enrolled (ACTIVE, no real group) in EVERY course of the Course table, including inactive ones
 * and courses created later. Called from studentAuth for test students (throttled per process), so a new
 * course appears for the test account automatically; idempotent (createMany skipDuplicates).
 */
export async function syncTestStudentEnrollments(prisma: PrismaClient, studentId: string, force = false) {
  const now = Date.now();
  if (!force && now - (testSyncAt.get(studentId) || 0) < TEST_SYNC_EVERY_MS) return;
  testSyncAt.set(studentId, now);
  const [courses, existing] = await Promise.all([
    prisma.course.findMany({ where: { lessons: { some: { isPublished: true } } }, select: { id: true } }), // only courses with published content
    prisma.studentCourse.findMany({ where: { studentId }, select: { courseId: true, status: true } }),
  ]);
  const have = new Set(existing.map((e) => e.courseId));
  const missing = courses.filter((c) => !have.has(c.id));
  // Courses without published lessons: drop the auto-enrollment (no progress can exist there), so the
  // test account lists only courses with material. They come back automatically once lessons appear.
  const withContent = new Set(courses.map((c) => c.id));
  const empty = existing.filter((e) => !withContent.has(e.courseId)).map((e) => e.courseId);
  if (empty.length) {
    await prisma.studentCourse.deleteMany({ where: { studentId, courseId: { in: empty }, course: { lessons: { none: { isPublished: true } } } } });
  }
  if (missing.length) {
    await prisma.studentCourse.createMany({
      data: missing.map((c) => ({ studentId, courseId: c.id, status: 'ACTIVE' as const, startDate: new Date(), groupId: null })),
      skipDuplicates: true,
    });
  }
  if (existing.some((e) => e.status !== 'ACTIVE')) {
    await prisma.studentCourse.updateMany({ where: { studentId, status: { not: 'ACTIVE' } }, data: { status: 'ACTIVE' } });
  }
}

/** Full access for a test student: every published lesson in course order, every EXAM quiz of the course. */
async function testStudentAccess(prisma: PrismaClient, studentId: string, courseId: string): Promise<StudentAccess> {
  const groupId = await studentGroupId(prisma, studentId, courseId);
  const [lessons, exams] = await Promise.all([
    prisma.lesson.findMany({
      where: { courseId, isPublished: true },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      select: { id: true },
    }),
    prisma.quiz.findMany({ where: { courseId, kind: 'EXAM' }, select: { id: true } }),
  ]);
  const now = new Date();
  const ordered = lessons.map((l, i) => ({ lessonId: l.id, position: i + 1, openedAt: now, openedById: null, dueAt: null, open: true }));
  return {
    groupId,
    noGroup: false,
    ordered,
    openIds: new Set(lessons.map((l) => l.id)),
    openQuizIds: new Set(exams.map((q) => q.id)),
  };
}

export async function studentAccess(prisma: PrismaClient, studentId: string, courseId: string): Promise<StudentAccess> {
  if (await isTestStudent(prisma, studentId)) return testStudentAccess(prisma, studentId, courseId);
  const sc = await prisma.studentCourse.findUnique({
    where: { studentId_courseId: { studentId, courseId } },
    select: { group: { select: { id: true, courseId: true, isDefault: true, selfPaced: true } } },
  });
  const groupId = sc?.group && sc.group.courseId === courseId && !sc.group.isDefault ? sc.group.id : null;
  if (groupId && sc?.group?.selfPaced) {
    // Self-paced: per-student sequential unlock (advanced here, so it is always up to date)
    const { advanced, ...access } = await selfPacedAccess(prisma, studentId, courseId, groupId);
    if (advanced.lessons.length || advanced.exams.length) await notifySelfPacedAdvance(prisma, studentId, courseId, advanced);
    return access;
  }
  if (!groupId) {
    // Not in a group: every published lesson is listed in course order but closed; no module exam is open.
    const lessons = await prisma.lesson.findMany({
      where: { courseId, isPublished: true },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      select: { id: true },
    });
    return {
      groupId: null,
      noGroup: true,
      ordered: lessons.map((l, i) => ({ lessonId: l.id, position: i + 1, openedAt: null, openedById: null, dueAt: null, open: false })),
      openIds: new Set(),
      openQuizIds: new Set(),
    };
  }
  const [rows, published, quizAccess] = await Promise.all([
    syncGroupLessons(prisma, groupId, courseId),
    prisma.lesson.findMany({ where: { courseId, isPublished: true }, select: { id: true } }),
    prisma.groupQuizAccess.findMany({ where: { groupId, openedAt: { not: null } }, select: { quizId: true } }),
  ]);
  const pub = new Set(published.map((l) => l.id));
  const ordered = rows.filter((r) => pub.has(r.lessonId)).map((r) => ({ ...r, open: !!r.openedAt }));
  return {
    groupId,
    noGroup: false,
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

/**
 * Course progress of one student = completed lessons among lessons opened for their group.
 * Self-paced students: among ALL published lessons (lessons open one by one, so «of the open ones» would
 * read 100 % after every lesson).
 */
export async function progressFromAccess(prisma: PrismaClient, studentId: string, access: StudentAccess): Promise<GroupProgress> {
  const open = access.openIds.size;
  const completed = open
    ? await prisma.lessonProgress.count({ where: { studentId, lessonId: { in: [...access.openIds] }, status: 'COMPLETED' } })
    : 0;
  const base = access.selfPaced ? access.ordered.length : open;
  return { percentage: base ? Math.round((completed / base) * 100) : 0, completed, open, total: access.ordered.length };
}

export async function studentProgress(prisma: PrismaClient, studentId: string, courseId: string): Promise<GroupProgress> {
  return progressFromAccess(prisma, studentId, await studentAccess(prisma, studentId, courseId));
}

/** Group-based progress of many students of one course (teacher lists): few queries, one sync per group. */
export async function courseProgressMap(prisma: PrismaClient, courseId: string, studentIds: string[]) {
  const out = new Map<string, GroupProgress & { groupId: string | null }>();
  if (!studentIds.length) return out;
  const [enrollments, published] = await Promise.all([
    prisma.studentCourse.findMany({
      where: { courseId, studentId: { in: studentIds } },
      select: { studentId: true, groupId: true, group: { select: { courseId: true, isDefault: true, selfPaced: true } } },
    }),
    prisma.lesson.findMany({ where: { courseId, isPublished: true }, select: { id: true } }),
  ]);
  const pub = new Set(published.map((l) => l.id));
  const groupOf = new Map(enrollments.map((e) => [e.studentId, effectiveGroupId(courseId, e.groupId, e.group?.courseId ?? null, e.group?.isDefault)]));
  // Self-paced students: their own unlocks (read-only), progress over all published lessons
  const selfPaced = new Map<string, Set<string>>();
  for (const e of enrollments) {
    const gid = groupOf.get(e.studentId);
    if (gid && e.group?.selfPaced) {
      selfPaced.set(e.studentId, (await selfPacedAccess(prisma, e.studentId, courseId, gid, { write: false })).openIds);
    }
  }
  const openByGroup = new Map<string, Set<string>>();
  for (const gid of new Set(groupOf.values())) {
    if (!gid) continue;
    const rows = await syncGroupLessons(prisma, gid, courseId);
    openByGroup.set(gid, new Set(rows.filter((r) => r.openedAt && pub.has(r.lessonId)).map((r) => r.lessonId)));
  }
  const allOpen = [...new Set([...openByGroup.values(), ...selfPaced.values()].flatMap((s) => [...s]))];
  const done = allOpen.length
    ? await prisma.lessonProgress.findMany({
        where: { studentId: { in: studentIds }, lessonId: { in: allOpen }, status: 'COMPLETED' },
        select: { studentId: true, lessonId: true },
      })
    : [];
  for (const sid of studentIds) {
    const gid = groupOf.get(sid) ?? null;
    const own = selfPaced.get(sid);
    const openSet = own || (gid && openByGroup.get(gid)) || new Set<string>();
    const completed = done.filter((d) => d.studentId === sid && openSet.has(d.lessonId)).length;
    const base = own ? pub.size : openSet.size;
    out.set(sid, {
      groupId: gid,
      percentage: base ? Math.round((completed / base) * 100) : 0,
      completed, open: openSet.size, total: pub.size,
    });
  }
  return out;
}

export const LOCKED_MESSAGE = 'This lesson has not been opened by the teacher yet';
