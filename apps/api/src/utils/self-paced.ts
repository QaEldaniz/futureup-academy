import type { Prisma, PrismaClient } from '@prisma/client';
import { notify } from './notify.js';
import { lessonNumbers, syncGroupLessons, type StudentAccess } from './lesson-access.js';

/**
 * Self-paced groups (Group.selfPaced): a student takes the course alone — no teacher, no live lessons.
 *
 * Progression is PER STUDENT (several students of one self-paced group never unlock lessons for each other):
 * - StudentLessonUnlock(studentId, lessonId): lessons unlocked for that student. The first published lesson
 *   (group order) is unlocked on first access; the next one is unlocked as soon as the previous one is DONE:
 *     · the lesson has gates (a published lesson quiz with questions and/or required, active assignments):
 *       every lesson quiz passed (best finished score ≥ 70 %) AND every required assignment handed in
 *       (SUBMITTED / LATE / GRADED / RETURNED);
 *     · no gates: the student marked the lesson done (LessonProgress COMPLETED, «Отметить выполненным»).
 *   Unlocks are monotonic (a later RETURNED / failed retake never locks a lesson again).
 * - StudentQuizUnlock(studentId, quizId): a module exam (EXAM without lesson) opens when every lesson of its
 *   module is unlocked and the module's last lesson (group order) is done. Module of a lesson = prefix of its
 *   number («2.5» → 2, lessonNumbers()); module of an exam = «модуль N» / «modul N» / «module N» in its title
 *   (or «уроках N.x» in the description). An exam whose module can't be found opens after the whole course.
 * - GroupLesson.openedAt / GroupQuizAccess of the self-paced group still open a lesson / exam for ALL its
 *   students (manual admin override); the progression never writes them.
 * - No deadlines: access.selfPaced makes effectiveDueDate() null (deadlines.ts), no reminders, never LATE.
 *
 * The progression is evaluated in studentAccess() (cheap: a few queries, only for self-paced students), so
 * it is self-healing (timed-out quiz attempts, lessons added later, …); the submit / quiz-complete / lesson
 * progress routes call it too, which notifies the student about what was just unlocked.
 *
 * Isolation: students of self-paced groups are invisible to the course TEACHERS (review queue, progress,
 * assignment submissions, attendance, journal, student lists, quiz stats, notifications). Admins / CEO see
 * everything. Helpers below build the Prisma filters used by those routes.
 */

/** Best finished attempt (percent) that passes a lesson quiz in a self-paced group. */
export const SELF_PACED_PASS_SCORE = 70;
/** Submission statuses that count as «handed in» for the progression. */
export const HANDED_IN = ['SUBMITTED', 'LATE', 'GRADED', 'RETURNED'] as const;
const FINISHED_ATTEMPT: Array<'COMPLETED' | 'GRADED' | 'TIMED_OUT'> = ['COMPLETED', 'GRADED', 'TIMED_OUT'];

// ---------------------------------------------------------------------------------------------------------
// Isolation (who sees self-paced students)
// ---------------------------------------------------------------------------------------------------------

export type Viewer = { id: string; type: string } | null | undefined;

/** Everyone except admins (CEO / admin panel) is kept away from self-paced students. */
export const hidesSelfPaced = (viewer: Viewer) => viewer?.type !== 'admin';

/** StudentCourse where-fragment: the enrollment is NOT in a self-paced group. */
export const NOT_SELF_PACED_ENROLLMENT: Prisma.StudentCourseWhereInput = {
  OR: [{ groupId: null }, { group: { selfPaced: false } }],
};

/** StudentCourse where-fragment for staff lists of a course: nothing for admins, no self-paced for teachers. */
export function staffEnrollmentWhere(viewer: Viewer): Prisma.StudentCourseWhereInput {
  return hidesSelfPaced(viewer) ? { AND: [NOT_SELF_PACED_ENROLLMENT] } : {};
}

/**
 * Student where-filter for staff views of ONE course: real (non-test) students, and for teachers only those
 * who are not in a self-paced group of that course.
 */
export function staffStudentWhere(viewer: Viewer, courseId: string): Prisma.StudentWhereInput {
  return hidesSelfPaced(viewer)
    ? { isTest: false, courses: { none: { courseId, group: { selfPaced: true } } } }
    : { isTest: false };
}

/** Student where-fragment: not in a self-paced group of this course (keeps test students; for one-student queries). */
export const notSelfPacedIn = (courseId: string): Prisma.StudentWhereInput => ({ courses: { none: { courseId, group: { selfPaced: true } } } });

/** (student, course) enrollments in self-paced groups, optionally limited to some courses. */
export async function selfPacedEnrollments(prisma: PrismaClient, courseIds?: string[]) {
  return prisma.studentCourse.findMany({
    where: { group: { selfPaced: true }, ...(courseIds ? { courseId: { in: courseIds } } : {}) },
    select: { studentId: true, courseId: true },
  });
}

/** Ids of the students in self-paced groups of a course. */
export async function selfPacedStudentIds(prisma: PrismaClient, courseId: string): Promise<string[]> {
  return (await selfPacedEnrollments(prisma, [courseId])).map((e) => e.studentId);
}

/**
 * AssignmentSubmission where-fragment for staff views across courses: hides submissions of self-paced
 * enrollments from teachers (exact per (student, course) pair). `{}` for admins / when there are none.
 */
export async function staffSubmissionWhere(prisma: PrismaClient, viewer: Viewer, courseIds?: string[]): Promise<Prisma.AssignmentSubmissionWhereInput> {
  if (!hidesSelfPaced(viewer)) return {};
  const pairs = await selfPacedEnrollments(prisma, courseIds);
  if (!pairs.length) return {};
  return { NOT: { OR: pairs.map((p) => ({ studentId: p.studentId, assignment: { courseId: p.courseId } })) } };
}

/** Is the student's enrollment in the course in a self-paced group? */
export async function isSelfPacedEnrollment(prisma: PrismaClient, studentId: string, courseId: string): Promise<boolean> {
  const sc = await prisma.studentCourse.findUnique({
    where: { studentId_courseId: { studentId, courseId } },
    select: { group: { select: { selfPaced: true, courseId: true } } },
  });
  return !!sc?.group?.selfPaced && sc.group.courseId === courseId;
}

/** Can this staff member see this student of this course? (teachers: not when the student is self-paced there) */
export async function staffCanSeeStudent(prisma: PrismaClient, viewer: Viewer, studentId: string, courseId: string) {
  return !hidesSelfPaced(viewer) || !(await isSelfPacedEnrollment(prisma, studentId, courseId));
}

// ---------------------------------------------------------------------------------------------------------
// Modules (lesson numbers / exam titles)
// ---------------------------------------------------------------------------------------------------------

/** «2.5» → "2", «2.18–2.19» → "2"; plain numbers ("7", fallback numbering) have no module. */
export function moduleOfLessonNumber(num: string | null | undefined): string | null {
  const m = /^\s*(\d+)\./.exec(num || '');
  return m ? m[1] : null;
}

const EXAM_MODULE_RES = [
  /модул[ьяюеи]?\s*№?\s*(\d+)/i,
  /\bmodul[ua]?\s*№?\s*(\d+)/i,
  /\bmodule\s*#?\s*(\d+)/i,
  /(\d+)\s*-?\s*(?:ci|cı|cu|cü|я|й)?\s*(?:modul|модул)/i,
];

/** Module number of an exam from its title (then description: «по урокам 2.1–2.17»), or null. */
export function moduleOfExam(q: { title: string; description?: string | null }): string | null {
  for (const re of EXAM_MODULE_RES) {
    const m = re.exec(q.title);
    if (m) return String(Number(m[1]));
  }
  const d = /(?:урок[а-яё]*|dərs[a-zəıöüğşç]*|lessons?)\s+(\d+)\.\d+/i.exec(q.description || '');
  return d ? String(Number(d[1])) : null;
}

// ---------------------------------------------------------------------------------------------------------
// Progression
// ---------------------------------------------------------------------------------------------------------

/** Which of the lessons are DONE for the student by the self-paced criterion. */
export async function lessonsDone(prisma: PrismaClient, studentId: string, lessonIds: string[]): Promise<Set<string>> {
  if (!lessonIds.length) return new Set();
  const [quizzes, assignments, progress] = await Promise.all([
    prisma.quiz.findMany({
      where: { lessonId: { in: lessonIds }, isActive: true, isPublished: true, kind: { not: 'PRACTICE' }, questions: { some: {} } },
      select: { id: true, lessonId: true, attempts: { where: { studentId, status: { in: FINISHED_ATTEMPT } }, select: { score: true } } },
    }),
    prisma.assignment.findMany({
      where: { lessonId: { in: lessonIds }, isActive: true, isOptional: false },
      select: { id: true, lessonId: true, submissions: { where: { studentId }, select: { status: true } } },
    }),
    prisma.lessonProgress.findMany({
      where: { studentId, lessonId: { in: lessonIds }, status: 'COMPLETED' },
      select: { lessonId: true },
    }),
  ]);
  const gates = new Map<string, boolean[]>();
  const add = (lid: string | null, ok: boolean) => { if (lid) gates.set(lid, [...(gates.get(lid) || []), ok]); };
  for (const q of quizzes) add(q.lessonId, q.attempts.some((a) => (a.score ?? -1) >= SELF_PACED_PASS_SCORE));
  for (const a of assignments) add(a.lessonId, (HANDED_IN as readonly string[]).includes(a.submissions[0]?.status ?? ''));
  const marked = new Set(progress.map((p) => p.lessonId));
  return new Set(lessonIds.filter((lid) => {
    const g = gates.get(lid);
    return g ? g.every(Boolean) : marked.has(lid);
  }));
}

export interface AdvanceResult {
  /** lessons unlocked by this call (not counting the very first lesson) */
  lessons: string[];
  /** module exams unlocked by this call */
  exams: string[];
}

/**
 * Access of a student in a self-paced group, advancing the progression first (idempotent, concurrency-safe:
 * unlock rows are inserted with ON CONFLICT DO NOTHING; only rows created by THIS call are reported in
 * `advanced`, so a notification is sent once). `write: false` (staff reports) computes the same open set
 * without inserting anything.
 */
export async function selfPacedAccess(
  prisma: PrismaClient, studentId: string, courseId: string, groupId: string, opts: { write?: boolean } = {},
): Promise<StudentAccess & { advanced: AdvanceResult }> {
  const write = opts.write !== false;
  const [rows, published, groupExams] = await Promise.all([
    syncGroupLessons(prisma, groupId, courseId),
    prisma.lesson.findMany({ where: { courseId, isPublished: true }, select: { id: true } }),
    prisma.groupQuizAccess.findMany({ where: { groupId, openedAt: { not: null } }, select: { quizId: true } }),
  ]);
  const pub = new Set(published.map((l) => l.id));
  const ordered = rows.filter((r) => pub.has(r.lessonId));
  const ids = ordered.map((r) => r.lessonId);

  const [unlockRows, examRows] = await Promise.all([
    ids.length ? prisma.studentLessonUnlock.findMany({ where: { studentId, lessonId: { in: ids } }, select: { lessonId: true, unlockedAt: true } }) : [],
    prisma.studentQuizUnlock.findMany({ where: { studentId, quiz: { courseId } }, select: { quizId: true } }),
  ]);
  const unlockedAt = new Map(unlockRows.map((u) => [u.lessonId, u.unlockedAt]));
  const open = new Set<string>([...unlockedAt.keys(), ...ordered.filter((r) => r.openedAt).map((r) => r.lessonId)]);

  const toUnlock: Array<{ lessonId: string; reason: string }> = [];
  if (ids.length && !open.has(ids[0])) {
    open.add(ids[0]);
    toUnlock.push({ lessonId: ids[0], reason: 'first' });
  }
  // One forward pass: an open + done lesson opens the next one (which is then checked in the same pass).
  const done = await lessonsDone(prisma, studentId, ids);
  for (let i = 0; i < ids.length - 1; i++) {
    if (open.has(ids[i]) && done.has(ids[i]) && !open.has(ids[i + 1])) {
      open.add(ids[i + 1]);
      toUnlock.push({ lessonId: ids[i + 1], reason: 'progress' });
    }
  }
  const advanced: AdvanceResult = { lessons: [], exams: [] };
  const now = new Date();
  if (toUnlock.length && write) {
    const created = await prisma.studentLessonUnlock.createManyAndReturn({
      data: toUnlock.map((u) => ({ studentId, lessonId: u.lessonId, reason: u.reason, unlockedAt: now })),
      skipDuplicates: true,
      select: { lessonId: true, reason: true },
    });
    for (const c of created) {
      unlockedAt.set(c.lessonId, now);
      if (c.reason !== 'first') advanced.lessons.push(c.lessonId);
    }
  }

  // Module exams
  const openExams = new Set<string>([...groupExams.map((q) => q.quizId), ...examRows.map((q) => q.quizId)]);
  const exams = await prisma.quiz.findMany({
    where: { courseId, kind: 'EXAM', lessonId: null },
    select: { id: true, title: true, description: true },
  });
  const closedExams = exams.filter((e) => !openExams.has(e.id));
  if (closedExams.length && ids.length) {
    const numbers = await lessonNumbers(prisma, courseId);
    const lessonsOf = new Map<string, string[]>(); // module -> lesson ids in group order
    for (const lid of ids) {
      const m = moduleOfLessonNumber(numbers.get(lid));
      if (m) lessonsOf.set(m, [...(lessonsOf.get(m) || []), lid]);
    }
    const complete = (lids: string[]) => lids.length > 0 && lids.every((l) => open.has(l)) && done.has(lids[lids.length - 1]);
    const ready = closedExams.filter((e) => {
      const m = moduleOfExam(e);
      return complete((m && lessonsOf.get(m)) || ids);
    });
    if (ready.length && !write) for (const e of ready) openExams.add(e.id);
    if (ready.length && write) {
      const created = await prisma.studentQuizUnlock.createManyAndReturn({
        data: ready.map((e) => ({ studentId, quizId: e.id, unlockedAt: now })),
        skipDuplicates: true,
        select: { quizId: true },
      });
      for (const c of created) { openExams.add(c.quizId); advanced.exams.push(c.quizId); }
    }
  }

  const orderedOut = ordered.map((r) => {
    const own = unlockedAt.get(r.lessonId) ?? null;
    return {
      lessonId: r.lessonId,
      position: r.position,
      openedAt: r.openedAt ?? own,
      openedById: r.openedAt ? r.openedById : null,
      dueAt: null, // self-paced: no deadlines
      open: open.has(r.lessonId),
    };
  });
  return {
    groupId,
    noGroup: false,
    selfPaced: true,
    ordered: orderedOut,
    openIds: new Set(orderedOut.filter((r) => r.open).map((r) => r.lessonId)),
    openQuizIds: openExams,
    advanced,
  };
}

/** Bell + push about lessons / exams the progression just unlocked for one student. Never throws. */
export async function notifySelfPacedAdvance(prisma: PrismaClient, studentId: string, courseId: string, adv: AdvanceResult) {
  try {
    if (adv.lessons.length) {
      const lessons = await prisma.lesson.findMany({
        where: { id: { in: adv.lessons } },
        select: { id: true, titleAz: true, titleRu: true, titleEn: true },
      });
      const one = lessons.length === 1 ? lessons[0] : null;
      if (lessons.length) {
        await notify(prisma, {
          recipients: [{ userId: studentId, userType: 'student' }],
          type: 'COURSE_UPDATE',
          title: one ? 'New Lesson Opened' : 'New Lessons Opened',
          message: one ? `Lesson "${one.titleEn}" is now open` : `${lessons.length} new lessons are now open`,
          link: one ? `/lms/student/courses/${courseId}/lessons/${one.id}` : `/lms/student/courses/${courseId}`,
          push: {
            key: 'LESSON_OPENED',
            params: {
              lesson: one
                ? { az: one.titleAz, ru: one.titleRu, en: one.titleEn }
                : { az: `${lessons.length} yeni dərs`, ru: `Новых уроков: ${lessons.length}`, en: `${lessons.length} new lessons` },
            },
          },
        });
      }
    }
    if (adv.exams.length) {
      const exams = await prisma.quiz.findMany({ where: { id: { in: adv.exams } }, select: { id: true, title: true } });
      for (const e of exams) {
        await notify(prisma, {
          recipients: [{ userId: studentId, userType: 'student' }],
          type: 'NEW_QUIZ',
          title: 'Exam Opened',
          message: `The module exam "${e.title}" is now open`,
          link: `/lms/student/courses/${courseId}/quizzes?quiz=${e.id}`,
          push: { key: 'NEW_QUIZ', params: { title: e.title } },
        });
      }
    }
  } catch {
    /* a notification never breaks the student's action */
  }
}

/**
 * Called after a student's action that may complete a lesson (quiz finished, assignment handed in, lesson
 * marked done): advances the progression and notifies. No-op for students outside self-paced groups.
 */
export async function advanceSelfPaced(prisma: PrismaClient, studentId: string, courseId: string) {
  const sc = await prisma.studentCourse.findUnique({
    where: { studentId_courseId: { studentId, courseId } },
    select: { group: { select: { id: true, selfPaced: true, courseId: true, isDefault: true } }, student: { select: { isTest: true } } },
  });
  const g = sc?.group;
  if (!g?.selfPaced || g.courseId !== courseId || g.isDefault || sc?.student.isTest) return null;
  const access = await selfPacedAccess(prisma, studentId, courseId, g.id);
  await notifySelfPacedAdvance(prisma, studentId, courseId, access.advanced);
  return access;
}

// ---------------------------------------------------------------------------------------------------------
// Recommended pace (soft hint, no deadlines)
// ---------------------------------------------------------------------------------------------------------

/** Lessons per week the school recommends to self-paced students (env SELF_PACED_LESSONS_PER_WEEK, default 3). */
export function lessonsPerWeek(): number {
  const n = Number(process.env.SELF_PACED_LESSONS_PER_WEEK);
  return Number.isFinite(n) && n > 0 && n <= 50 ? n : 3;
}

/** Recommended pace vs the enrollment date: how many lessons «by plan» and how many are done. */
export function paceOf(startDate: Date | null, completed: number, total: number, now = new Date()) {
  const perWeek = lessonsPerWeek();
  const weeks = startDate ? Math.max(0, (now.getTime() - startDate.getTime()) / (7 * 24 * 3600 * 1000)) : 0;
  const expected = Math.min(total, Math.ceil(weeks * perWeek) || (total ? 1 : 0));
  return {
    lessonsPerWeek: perWeek,
    expected,
    completed,
    total,
    /** ahead / on track (within one lesson) / behind */
    status: (completed >= expected ? 'on_track' : expected - completed <= 1 ? 'on_track' : 'behind') as 'on_track' | 'behind',
    weeksLeft: total > completed ? Math.ceil((total - completed) / perWeek) : 0,
  };
}
