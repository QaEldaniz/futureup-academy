import { Prisma, PrismaClient } from '@prisma/client';
import { bakuDateString } from './activity.js';
import { assignmentOpen, effectiveGroupId, quizOpen, type StudentAccess } from './lesson-access.js';
import { effectiveDueDate } from './deadlines.js';
import { selfPacedAccess } from './self-paced.js';
import {
  dateColumnRange, timeRange, daysBetween, addDays, emptyAttendance, addAttendance, attendancePercent, riskOf,
  courseRunning, DEFAULT_PASS, type Period, type AttendanceCounts, type WorkStat,
} from './ceo-activity.js';

/**
 * «Student progress» report shared by the CEO page (GET /api/admin/ceo/activity) and the teacher page
 * (GET /api/teacher/courses/:courseId/progress). One row per student, with a per-course breakdown.
 *
 * - Quizzes / assignments count only what is AVAILABLE to the student (same rules as the student sees them,
 *   lesson-access.ts quizOpen / assignmentOpen): linked to a lesson that is published and opened for the
 *   student's group, or not linked to a lesson (EXAM without lesson: opened for the group). PRACTICE quizzes
 *   are not graded work and are never counted. Read-only: no lazy GroupLesson rows are created here
 *   (a missing row = closed, exactly what studentAccess() would create).
 * - Optional («Доп.», Assignment.isOptional) assignments are not required work: they are not in
 *   assignmentsTotal / assignmentsSubmitted / assignmentsOverdue (shown separately as assignmentsOptional*),
 *   but their grades count in the average and their submissions in «pending review».
 * - Overdue = not handed in after the EFFECTIVE deadline (assignment.dueDate ?? the group's lesson deadline).
 * - Finished quiz attempts: COMPLETED / TIMED_OUT / GRADED.
 * - Time, attendance and AI questions are for the period; lessons, quizzes, assignments, bug reports, overall
 *   are cumulative.
 * - No AI conversation texts, no payment data here.
 */

export const DONE_ATTEMPT = ['COMPLETED', 'TIMED_OUT', 'GRADED'] as const;
/** Submitted and waiting for the teacher's grade. */
const PENDING_STATUSES = new Set(['SUBMITTED', 'LATE']);

const round1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);
const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
export const enrollmentKey = (studentId: string, courseId: string) => `${studentId}|${courseId}`;
const key = enrollmentKey;

/** Enrollment row the report works on (the caller decides which student fields are exposed). */
export interface ProgressEnrollment<S extends { id: string; name: string } = { id: string; name: string }> {
  studentId: string;
  courseId: string;
  status: string;
  groupId: string | null;
  group: { id: string; name: string; isDefault: boolean; courseId?: string } | null;
  student: S;
  course: { id: string; titleAz: string; titleRu: string; titleEn: string };
}

type Row = ProgressEnrollment<{ id: string; name: string }>;

export interface GradeStat {
  quizAvg: number | null; quizzesDone: number; quizzesPassed: number; quizzesTotal: number;
  /** required assignments only (assignmentsGraded / assignmentsPending / assignmentAvg: all) */
  assignmentAvg: number | null; assignmentsSubmitted: number; assignmentsGraded: number; assignmentsPending: number;
  assignmentsTotal: number; assignmentsOverdue: number;
  /** optional («Доп.») assignments available / handed in */
  assignmentsOptionalTotal: number; assignmentsOptionalSubmitted: number;
  journalAvg: number | null; journalCount: number; overall: number | null;
}

export interface TimeStat {
  /** active + passive seconds in the period */
  totalSeconds: number; activeSeconds: number;
  /** web = total − mobile (time of rows written before the split counts as web, see unsplitSeconds) */
  webSeconds: number; mobileSeconds: number; unsplitSeconds: number;
  activeDays: number; avgMinutesPerDay: number | null;
  lastSeenAt: Date | null; lastWebAt: Date | null; lastMobileAt: Date | null;
}

const groupOf = (e: Row) => effectiveGroupId(e.courseId, e.groupId, e.group?.courseId, e.group?.isDefault);

/**
 * Lesson / quiz access of every enrollment, read-only (no GroupLesson rows are created).
 * Same result as studentAccess() for real students: no group = nothing gated is open.
 * `ordered` holds only the OPENED lessons (with openedAt / dueAt: effective deadlines, course start).
 */
export async function accessOfEnrollments(prisma: PrismaClient, rows: Row[]): Promise<Map<string, StudentAccess>> {
  const groupIds = [...new Set(rows.map(groupOf).filter((g): g is string => !!g))];
  const [opened, quizAccess] = groupIds.length
    ? await Promise.all([
        prisma.groupLesson.findMany({
          where: { groupId: { in: groupIds }, openedAt: { not: null }, lesson: { isPublished: true } },
          select: { groupId: true, lessonId: true, position: true, openedAt: true, openedById: true, dueAt: true },
          orderBy: { position: 'asc' },
        }),
        prisma.groupQuizAccess.findMany({ where: { groupId: { in: groupIds }, openedAt: { not: null } }, select: { groupId: true, quizId: true } }),
      ])
    : [[], []];
  const lessonsBy = new Map<string, Set<string>>();
  const rowsBy = new Map<string, StudentAccess['ordered']>();
  for (const o of opened) {
    lessonsBy.set(o.groupId, (lessonsBy.get(o.groupId) || new Set()).add(o.lessonId));
    const { groupId, ...row } = o;
    rowsBy.set(groupId, [...(rowsBy.get(groupId) || []), { ...row, open: true }]);
  }
  const quizzesBy = new Map<string, Set<string>>();
  for (const o of quizAccess) quizzesBy.set(o.groupId, (quizzesBy.get(o.groupId) || new Set()).add(o.quizId));
  const out = new Map<string, StudentAccess>();
  // Self-paced groups: per-student unlocks (read-only), no deadlines
  const selfPacedGroups = new Set(groupIds.length
    ? (await prisma.group.findMany({ where: { id: { in: groupIds }, selfPaced: true }, select: { id: true } })).map((g) => g.id)
    : []);
  for (const e of rows) {
    const gid = groupOf(e);
    if (gid && selfPacedGroups.has(gid)) {
      const { advanced: _a, ...acc } = await selfPacedAccess(prisma, e.studentId, e.courseId, gid, { write: false });
      out.set(key(e.studentId, e.courseId), { ...acc, ordered: acc.ordered.filter((r) => r.open) });
      continue;
    }
    out.set(key(e.studentId, e.courseId), {
      groupId: gid,
      noGroup: !gid,
      ordered: (gid && rowsBy.get(gid)) || [],
      openIds: (gid && lessonsBy.get(gid)) || new Set(),
      openQuizIds: (gid && quizzesBy.get(gid)) || new Set(),
    });
  }
  return out;
}

/** Graded quizzes (not PRACTICE) and active assignments of the courses, with what decides their availability. */
async function courseWork(prisma: PrismaClient, courseIds: string[]) {
  const [quizzes, assignments] = await Promise.all([
    prisma.quiz.findMany({
      where: { courseId: { in: courseIds }, isActive: true, isPublished: true, kind: { not: 'PRACTICE' } },
      select: { id: true, title: true, courseId: true, lessonId: true, kind: true, category: true, passingScore: true },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.assignment.findMany({
      where: { courseId: { in: courseIds }, isActive: true },
      select: { id: true, title: true, courseId: true, lessonId: true, dueDate: true, maxScore: true, isOptional: true },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
    }),
  ]);
  return { quizzes, assignments };
}

/**
 * Success of each enrollment (student × course), all time, over AVAILABLE work only: best attempt of each
 * available quiz, graded / pending submissions of available assignments, journal grades; overall = average.
 */
export async function gradeStats(
  prisma: PrismaClient, rows: Row[], now: Date = new Date(), access?: Map<string, StudentAccess>,
): Promise<Map<string, GradeStat>> {
  const out = new Map<string, GradeStat>();
  if (!rows.length) return out;
  const studentIds = [...new Set(rows.map((r) => r.studentId))];
  const courseIds = [...new Set(rows.map((r) => r.courseId))];
  const [acc, work, attempts, submissions, grades] = await Promise.all([
    access ? Promise.resolve(access) : accessOfEnrollments(prisma, rows),
    courseWork(prisma, courseIds),
    prisma.quizAttempt.findMany({
      where: { studentId: { in: studentIds }, status: { in: [...DONE_ATTEMPT] }, score: { not: null }, quiz: { courseId: { in: courseIds }, kind: { not: 'PRACTICE' } } },
      select: { studentId: true, quizId: true, score: true, quiz: { select: { courseId: true } } },
    }),
    prisma.assignmentSubmission.findMany({
      where: { studentId: { in: studentIds }, assignment: { courseId: { in: courseIds } }, status: { not: 'NOT_SUBMITTED' } },
      select: { studentId: true, assignmentId: true, grade: true, status: true, assignment: { select: { courseId: true } } },
    }),
    prisma.grade.findMany({
      where: { studentId: { in: studentIds }, courseId: { in: courseIds } },
      select: { studentId: true, courseId: true, value: true, maxValue: true },
    }),
  ]);

  const quizzesOf = new Map<string, typeof work.quizzes>();
  for (const q of work.quizzes) quizzesOf.set(q.courseId, [...(quizzesOf.get(q.courseId) || []), q]);
  const assignmentsOf = new Map<string, typeof work.assignments>();
  for (const a of work.assignments) assignmentsOf.set(a.courseId, [...(assignmentsOf.get(a.courseId) || []), a]);

  const bestBy = new Map<string, Map<string, number>>();
  for (const a of attempts) {
    const k = key(a.studentId, a.quiz.courseId);
    const m = bestBy.get(k) || new Map<string, number>();
    m.set(a.quizId, Math.max(m.get(a.quizId) ?? 0, a.score ?? 0));
    bestBy.set(k, m);
  }
  const subsBy = new Map<string, Map<string, { grade: number | null; status: string }>>();
  for (const s of submissions) {
    const k = key(s.studentId, s.assignment.courseId);
    const m = subsBy.get(k) || new Map();
    m.set(s.assignmentId, { grade: s.grade, status: s.status });
    subsBy.set(k, m);
  }
  const journal = new Map<string, number[]>();
  for (const g of grades) {
    if (!(g.maxValue > 0)) continue;
    const k = key(g.studentId, g.courseId);
    journal.set(k, [...(journal.get(k) || []), Math.min(100, (g.value / g.maxValue) * 100)]);
  }

  for (const e of rows) {
    const k = key(e.studentId, e.courseId);
    const a = acc.get(k)!;
    const quizzes = (quizzesOf.get(e.courseId) || []).filter((q) => quizOpen(q, a));
    const assignments = (assignmentsOf.get(e.courseId) || []).filter((x) => assignmentOpen(x, a));
    const best = bestBy.get(k) || new Map<string, number>();
    const done = quizzes.filter((q) => best.has(q.id)).map((q) => ({ score: best.get(q.id)!, pass: q.passingScore || DEFAULT_PASS }));
    const subs = subsBy.get(k) || new Map<string, { grade: number | null; status: string }>();
    let submitted = 0;
    let pending = 0;
    let overdue = 0;
    let optionalTotal = 0;
    let optionalSubmitted = 0;
    const graded: number[] = [];
    for (const x of assignments) {
      const s = subs.get(x.id);
      if (x.isOptional) optionalTotal++;
      if (!s) {
        const due = x.isOptional ? null : effectiveDueDate(x, a);
        if (due && due < now) overdue++;
        continue;
      }
      if (x.isOptional) optionalSubmitted++;
      else submitted++;
      if (s.grade !== null && x.maxScore > 0) graded.push(Math.min(100, (s.grade / x.maxScore) * 100));
      else if (s.grade === null && PENDING_STATUSES.has(s.status)) pending++;
    }
    const j = journal.get(k) || [];
    const quizAvg = avg(done.map((d) => d.score));
    const assignmentAvg = avg(graded);
    const journalAvg = avg(j);
    const parts = [quizAvg, assignmentAvg, journalAvg].filter((x): x is number => x !== null);
    out.set(k, {
      quizAvg: round1(quizAvg),
      quizzesDone: done.length,
      quizzesPassed: done.filter((d) => d.score >= d.pass).length,
      quizzesTotal: quizzes.length,
      assignmentAvg: round1(assignmentAvg),
      assignmentsSubmitted: submitted,
      assignmentsGraded: graded.length,
      assignmentsPending: pending,
      assignmentsTotal: assignments.length - optionalTotal,
      assignmentsOverdue: overdue,
      assignmentsOptionalTotal: optionalTotal,
      assignmentsOptionalSubmitted: optionalSubmitted,
      journalAvg: round1(journalAvg),
      journalCount: j.length,
      overall: round1(avg(parts)),
    });
  }
  return out;
}

/** Lessons opened for the student's group (published) vs completed, per enrollment. */
async function lessonStats(prisma: PrismaClient, rows: Row[], access: Map<string, StudentAccess>) {
  const allOpen = [...new Set([...access.values()].flatMap((a) => [...a.openIds]))];
  const done = allOpen.length
    ? await prisma.lessonProgress.findMany({
        where: { studentId: { in: [...new Set(rows.map((r) => r.studentId))] }, lessonId: { in: allOpen }, status: 'COMPLETED' },
        select: { studentId: true, lessonId: true },
      })
    : [];
  const doneBy = new Map<string, Set<string>>();
  for (const d of done) doneBy.set(d.studentId, (doneBy.get(d.studentId) || new Set()).add(d.lessonId));
  const out = new Map<string, { opened: number; completed: number; percent: number | null }>();
  for (const e of rows) {
    const open = access.get(key(e.studentId, e.courseId))!.openIds;
    const mine = doneBy.get(e.studentId) || new Set<string>();
    const completed = [...open].filter((id) => mine.has(id)).length;
    out.set(key(e.studentId, e.courseId), { opened: open.size, completed, percent: open.size ? Math.round((completed / open.size) * 100) : null });
  }
  return out;
}

/** Time per student in the period + last visit (web / app) + «never logged in». Rows before the split count as web. */
async function timeStats(prisma: PrismaClient, studentIds: string[], range: Period) {
  const [sums, last, logins] = await Promise.all([
    prisma.studentActivity.groupBy({
      by: ['studentId'],
      where: { studentId: { in: studentIds }, date: dateColumnRange(range) },
      _sum: { activeSeconds: true, passiveSeconds: true, webSeconds: true, mobileSeconds: true },
      _count: { _all: true },
    }),
    prisma.$queryRaw<Array<{ studentId: string; lastSeenAt: Date | null; lastWebAt: Date | null; lastMobileAt: Date | null }>>(Prisma.sql`
      SELECT "studentId",
             MAX("lastPingAt") AS "lastSeenAt",
             MAX(CASE WHEN "lastWebAt" IS NULL AND "lastMobileAt" IS NULL THEN "lastPingAt" ELSE "lastWebAt" END) AS "lastWebAt",
             MAX("lastMobileAt") AS "lastMobileAt"
      FROM "student_activity"
      WHERE "studentId" IN (${Prisma.join(studentIds)})
      GROUP BY "studentId"`),
    prisma.student.findMany({ where: { id: { in: studentIds } }, select: { id: true, lastLoginAt: true } }),
  ]);
  const out = new Map<string, TimeStat & { neverLoggedIn: boolean }>();
  const loggedIn = new Set(logins.filter((l) => l.lastLoginAt).map((l) => l.id));
  const hasActivity = new Set(last.map((l) => l.studentId));
  for (const id of studentIds) {
    out.set(id, {
      totalSeconds: 0, activeSeconds: 0, webSeconds: 0, mobileSeconds: 0, unsplitSeconds: 0, activeDays: 0, avgMinutesPerDay: null,
      lastSeenAt: null, lastWebAt: null, lastMobileAt: null,
      neverLoggedIn: !loggedIn.has(id) && !hasActivity.has(id),
    });
  }
  for (const s of sums) {
    const t = out.get(s.studentId)!;
    const active = s._sum.activeSeconds || 0;
    t.totalSeconds = active + (s._sum.passiveSeconds || 0);
    t.activeSeconds = active;
    t.mobileSeconds = s._sum.mobileSeconds || 0;
    t.unsplitSeconds = Math.max(0, t.totalSeconds - (s._sum.webSeconds || 0) - t.mobileSeconds);
    t.webSeconds = t.totalSeconds - t.mobileSeconds;
    t.activeDays = s._count._all;
    t.avgMinutesPerDay = t.activeDays ? Math.round(t.totalSeconds / t.activeDays / 60) : null;
  }
  for (const l of last) Object.assign(out.get(l.studentId)!, { lastSeenAt: l.lastSeenAt, lastWebAt: l.lastWebAt, lastMobileAt: l.lastMobileAt });
  return out;
}

/** Questions to the AI tutor (count only, no texts) per enrollment in the period. */
async function aiQuestionStats(prisma: PrismaClient, studentIds: string[], courseIds: string[], range: Period) {
  const rows = await prisma.aiChatMessage.groupBy({
    by: ['studentId', 'courseId'],
    where: { studentId: { in: studentIds }, courseId: { in: courseIds }, role: 'user', createdAt: timeRange(range) },
    _count: { _all: true },
  });
  return new Map(rows.map((r) => [key(r.studentId, r.courseId), r._count._all]));
}

/** FutureMart bug reports per enrollment (all time): total and found (teacher verdict overrides the auto verdict). */
async function bugReportStats(prisma: PrismaClient, studentIds: string[], courseIds: string[]) {
  const rows = await prisma.bugReport.findMany({
    where: { studentId: { in: studentIds }, courseId: { in: courseIds } },
    select: { studentId: true, courseId: true, verdict: true, teacherVerdict: true },
  });
  const out = new Map<string, { total: number; found: number }>();
  for (const r of rows) {
    const k = key(r.studentId, r.courseId);
    const v = out.get(k) || { total: 0, found: 0 };
    v.total++;
    if ((r.teacherVerdict ?? r.verdict) === 'found') v.found++;
    out.set(k, v);
  }
  return out;
}

export const PROGRESS_SORTS = new Set(['name', 'time', 'attendance', 'overall', 'risk', 'lastSeen']);

/**
 * The report: one row per student (with `courses`), summary counters. `rows` = enrollments of real students
 * (the caller filters by course / group / status / search). The `student` object of the first enrollment
 * of each student is returned as is.
 */
export async function buildProgressReport<S extends { id: string; name: string }>(
  prisma: PrismaClient, rows: Array<ProgressEnrollment<S>>, range: Period, opts: { now?: Date; sort?: string; limit?: number } = {},
) {
  const now = opts.now ?? new Date();
  if (!rows.length) {
    return {
      summary: {
        students: 0, activeStudents: 0, totalSeconds: 0, webSeconds: 0, mobileSeconds: 0, unsplitSeconds: 0,
        attendancePercent: null as number | null, atRisk: 0, pendingReview: 0, neverLoggedIn: 0,
      },
      students: [] as never[],
    };
  }
  const studentIds = [...new Set(rows.map((r) => r.studentId))];
  const courseIds = [...new Set(rows.map((r) => r.courseId))];
  const access = await accessOfEnrollments(prisma, rows);
  const [grades, lessons, time, ai, bugs, att] = await Promise.all([
    gradeStats(prisma, rows, now, access),
    lessonStats(prisma, rows, access),
    timeStats(prisma, studentIds, range),
    aiQuestionStats(prisma, studentIds, courseIds, range),
    bugReportStats(prisma, studentIds, courseIds),
    prisma.attendance.groupBy({
      by: ['studentId', 'courseId', 'status'],
      where: { studentId: { in: studentIds }, courseId: { in: courseIds }, date: timeRange(range) },
      _count: { _all: true },
    }),
  ]);
  const attBy = new Map<string, AttendanceCounts>();
  for (const a of att) {
    const k = key(a.studentId, a.courseId);
    const c = attBy.get(k) || emptyAttendance();
    addAttendance(c, a.status, a._count._all);
    attBy.set(k, c);
  }

  const byStudentId = new Map<string, Array<ProgressEnrollment<S>>>();
  for (const e of rows) byStudentId.set(e.studentId, [...(byStudentId.get(e.studentId) || []), e]);

  const summaryAtt = emptyAttendance();
  let students = [...byStudentId.values()].map((list) => {
    const st = list[0].student;
    const courses = list.map((e) => {
      const k = key(e.studentId, e.courseId);
      const acc = access.get(k)!;
      const a = attBy.get(k) || emptyAttendance();
      a.percent = attendancePercent(a);
      const b = bugs.get(k) || { total: 0, found: 0 };
      return {
        course: { id: e.course.id, titleAz: e.course.titleAz, titleRu: e.course.titleRu, titleEn: e.course.titleEn },
        group: e.group && !e.group.isDefault ? { id: e.group.id, name: e.group.name } : null,
        status: e.status,
        lessons: lessons.get(k)!,
        ...grades.get(k)!,
        aiQuestions: ai.get(k) || 0,
        bugReports: b.total,
        bugReportsFound: b.found,
        attendance: a,
        /** the group's course has been running long enough to judge the student's work (see courseRunning) */
        running: courseRunning(acc.ordered, now),
      };
    });
    type C = (typeof courses)[number];
    const sum = (f: (c: C) => number) => courses.reduce((s, c) => s + f(c), 0);
    const wavg = (f: (c: C) => number | null, w: (c: C) => number) => {
      const parts = courses.filter((c) => f(c) !== null && w(c) > 0);
      const n = parts.reduce((s, c) => s + w(c), 0);
      return n ? round1(parts.reduce((s, c) => s + f(c)! * w(c), 0) / n) : null;
    };
    const opened = sum((c) => c.lessons.opened);
    const completed = sum((c) => c.lessons.completed);
    const attendance = emptyAttendance();
    for (const c of courses) for (const s of ['present', 'late', 'absent', 'excused'] as const) attendance[s] += c.attendance[s];
    attendance.total = attendance.present + attendance.late + attendance.absent + attendance.excused;
    attendance.percent = attendancePercent(attendance);
    for (const s of ['present', 'late', 'absent', 'excused', 'total'] as const) summaryAtt[s] += attendance[s];
    const overall = round1(avg(courses.map((c) => c.overall).filter((x): x is number => x !== null)));
    const overdue = sum((c) => c.assignmentsOverdue);
    const { neverLoggedIn, ...t } = time.get(st.id)!;
    // «almost nothing done» is judged only over courses that have been running long enough
    const running = courses.filter((c) => c.running);
    const work: WorkStat | null = running.length ? {
      quizzesDone: running.reduce((s, c) => s + c.quizzesDone, 0),
      quizzesTotal: running.reduce((s, c) => s + c.quizzesTotal, 0),
      assignmentsSubmitted: running.reduce((s, c) => s + c.assignmentsSubmitted, 0),
      assignmentsTotal: running.reduce((s, c) => s + c.assignmentsTotal, 0),
    } : null;
    const risk = riskOf({ lastSeenAt: t.lastSeenAt, attendancePercent: attendance.percent, overall, overdue, neverLoggedIn, work }, now);
    return {
      student: st,
      courses,
      time: t,
      neverLoggedIn,
      lessons: { opened, completed, percent: opened ? Math.round((completed / opened) * 100) : null },
      quizzes: { avg: wavg((c) => c.quizAvg, (c) => c.quizzesDone), done: sum((c) => c.quizzesDone), passed: sum((c) => c.quizzesPassed), total: sum((c) => c.quizzesTotal) },
      assignments: {
        avg: wavg((c) => c.assignmentAvg, (c) => c.assignmentsGraded),
        submitted: sum((c) => c.assignmentsSubmitted), total: sum((c) => c.assignmentsTotal), overdue,
        pendingReview: sum((c) => c.assignmentsPending),
        optionalTotal: sum((c) => c.assignmentsOptionalTotal), optionalSubmitted: sum((c) => c.assignmentsOptionalSubmitted),
      },
      ai: { questions: sum((c) => c.aiQuestions) },
      bugReports: { total: sum((c) => c.bugReports), found: sum((c) => c.bugReportsFound) },
      overall,
      attendance,
      // low_work: the counts it was judged on (courses running long enough), for «тесты 0/12, задания 0/20»
      risk: risk.reasons.includes('low_work') ? { ...risk, work: work! } : risk,
    };
  });

  const sort = opts.sort && PROGRESS_SORTS.has(opts.sort) ? opts.sort : 'name';
  const riskRank = { high: 2, medium: 1, ok: 0 } as const;
  const nullLast = (v: number | null, dir: 1 | -1) => (v === null ? Infinity : v * dir);
  if (sort === 'time') students.sort((a, b) => b.time.totalSeconds - a.time.totalSeconds);
  else if (sort === 'attendance') students.sort((a, b) => nullLast(a.attendance.percent, 1) - nullLast(b.attendance.percent, 1));
  else if (sort === 'overall') students.sort((a, b) => nullLast(a.overall, 1) - nullLast(b.overall, 1));
  else if (sort === 'risk') students.sort((a, b) => riskRank[b.risk.level] - riskRank[a.risk.level] || b.risk.reasons.length - a.risk.reasons.length);
  else if (sort === 'lastSeen') students.sort((a, b) => (b.time.lastSeenAt?.getTime() ?? 0) - (a.time.lastSeenAt?.getTime() ?? 0));
  students = students.slice(0, opts.limit ?? 2000);

  const summary = {
    students: students.length,
    activeStudents: students.filter((s) => s.time.totalSeconds > 0).length,
    totalSeconds: students.reduce((s, x) => s + x.time.totalSeconds, 0),
    webSeconds: students.reduce((s, x) => s + x.time.webSeconds, 0),
    mobileSeconds: students.reduce((s, x) => s + x.time.mobileSeconds, 0),
    unsplitSeconds: students.reduce((s, x) => s + x.time.unsplitSeconds, 0),
    attendancePercent: attendancePercent(summaryAtt),
    atRisk: students.filter((s) => s.risk.level !== 'ok').length,
    pendingReview: students.reduce((s, x) => s + x.assignments.pendingReview, 0),
    neverLoggedIn: students.filter((s) => s.neverLoggedIn).length,
  };
  return { summary, students };
}

/**
 * Detail of one student (all `rows` belong to that student): daily series (web / app minutes, quizzes,
 * assignments, attendance marks) + the available quizzes / assignments and the attendance marks of the period.
 */
export async function buildProgressDetail(prisma: PrismaClient, studentId: string, rows: Row[], range: Period, now: Date = new Date()) {
  const courseIds = rows.map((r) => r.courseId);
  const [access, work, activity, attempts, submissions, attendance] = await Promise.all([
    accessOfEnrollments(prisma, rows),
    courseWork(prisma, courseIds),
    prisma.studentActivity.findMany({
      where: { studentId, date: dateColumnRange(range) },
      select: { date: true, activeSeconds: true, passiveSeconds: true, webSeconds: true, mobileSeconds: true },
      orderBy: { date: 'asc' },
    }),
    prisma.quizAttempt.findMany({
      where: { studentId, status: { in: [...DONE_ATTEMPT] }, quiz: { courseId: { in: courseIds }, kind: { not: 'PRACTICE' } } },
      select: { quizId: true, score: true, completedAt: true, startedAt: true },
    }),
    prisma.assignmentSubmission.findMany({
      where: { studentId, assignment: { courseId: { in: courseIds } } },
      select: { assignmentId: true, status: true, grade: true, submittedAt: true },
    }),
    prisma.attendance.findMany({
      where: { studentId, courseId: { in: courseIds }, date: timeRange(range) },
      select: { date: true, status: true, courseId: true },
      orderBy: { date: 'asc' },
    }),
  ]);
  const accessOf = (courseId: string) => access.get(key(studentId, courseId))!;
  const quizzes = work.quizzes.filter((q) => quizOpen(q, accessOf(q.courseId)));
  const subOf = new Map(submissions.map((s) => [s.assignmentId, s]));
  const assignments = work.assignments
    .filter((a) => assignmentOpen(a, accessOf(a.courseId)))
    .map((a) => ({ ...a, submission: subOf.get(a.id) }));

  // Series: from the period start (or the first known day for "all") to its end, every day.
  const firstDay = range.from ?? [
    activity[0] ? activity[0].date.toISOString().slice(0, 10) : null,
    attendance[0] ? bakuDateString(attendance[0].date) : null,
  ].filter((d): d is string => !!d).sort()[0] ?? range.to;
  const from = firstDay < addDays(range.to, -730) ? addDays(range.to, -730) : firstDay;
  const days = new Map(daysBetween(from, range.to).map((d) => [d, {
    date: d, webSeconds: 0, mobileSeconds: 0, activeSeconds: 0, totalSeconds: 0, quizzes: 0, assignments: 0, attendance: null as string | null,
  }]));
  for (const a of activity) {
    const d = days.get(a.date.toISOString().slice(0, 10));
    if (!d) continue;
    d.totalSeconds = a.activeSeconds + a.passiveSeconds;
    d.activeSeconds = a.activeSeconds;
    d.mobileSeconds = a.mobileSeconds;
    d.webSeconds = d.totalSeconds - a.mobileSeconds;
  }
  for (const a of attempts) {
    const d = days.get(bakuDateString(a.completedAt || a.startedAt));
    if (d) d.quizzes++;
  }
  for (const s of submissions) {
    const d = s.submittedAt && s.status !== 'NOT_SUBMITTED' ? days.get(bakuDateString(s.submittedAt)) : undefined;
    if (d) d.assignments++;
  }
  for (const a of attendance) {
    const d = days.get(bakuDateString(a.date));
    if (d && (!d.attendance || a.status === 'ABSENT')) d.attendance = a.status;
  }

  const best = new Map<string, { best: number; attempts: number; lastAt: Date | null }>();
  for (const a of attempts) {
    const b = best.get(a.quizId) || { best: 0, attempts: 0, lastAt: null };
    b.best = Math.max(b.best, a.score ?? 0);
    b.attempts++;
    const at = a.completedAt || a.startedAt;
    if (!b.lastAt || at > b.lastAt) b.lastAt = at;
    best.set(a.quizId, b);
  }

  return {
    range,
    courses: rows.map((e) => ({
      course: { id: e.course.id, titleAz: e.course.titleAz, titleRu: e.course.titleRu, titleEn: e.course.titleEn },
      group: e.group && !e.group.isDefault ? { id: e.group.id, name: e.group.name } : null,
      status: e.status,
    })),
    days: [...days.values()],
    quizzes: quizzes.map((z) => {
      const b = best.get(z.id);
      const pass = z.passingScore || DEFAULT_PASS;
      return {
        id: z.id, title: z.title, courseId: z.courseId, kind: z.kind, passingScore: pass,
        best: b ? round1(b.best) : null, attempts: b?.attempts || 0, lastAt: b?.lastAt || null, passed: b ? b.best >= pass : null,
      };
    }),
    assignments: assignments.map((a) => {
      const s = a.submission;
      const submitted = !!s && s.status !== 'NOT_SUBMITTED';
      const due = effectiveDueDate(a, accessOf(a.courseId));
      return {
        id: a.id, title: a.title, courseId: a.courseId, dueDate: a.dueDate, effectiveDueDate: due, maxScore: a.maxScore,
        isOptional: a.isOptional,
        status: submitted ? s!.status : 'NOT_SUBMITTED',
        submittedAt: s?.submittedAt || null,
        grade: s?.grade ?? null,
        percent: s?.grade != null && a.maxScore > 0 ? round1(Math.min(100, (s.grade / a.maxScore) * 100)) : null,
        pendingReview: submitted && s!.grade === null && PENDING_STATUSES.has(s!.status),
        overdue: !a.isOptional && !submitted && !!due && due < now,
      };
    }),
    attendance: attendance.map((a) => ({ date: bakuDateString(a.date), status: a.status, courseId: a.courseId })),
  };
}
