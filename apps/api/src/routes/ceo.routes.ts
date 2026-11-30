import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { Prisma } from '@prisma/client';
import { adminWriteAuth } from '../middleware/auth.middleware.js';
import { auditLog } from '../utils/audit.js';
import { bakuDateString } from '../utils/activity.js';
import { realStudentWhere } from '../utils/real-students.js';
import { enrollmentPayments, currentMonth, MONTH_RE } from '../utils/payments.js';
import {
  parsePeriod, dateColumnRange, timeRange, daysBetween, addDays, emptyAttendance, addAttendance, attendancePercent, riskOf,
  DEFAULT_PASS, type Period, type AttendanceCounts,
} from '../utils/ceo-activity.js';

/**
 * CEO dashboard + tuition payments. Registered under /api/admin/ceo.
 *
 * Reading: CEO, ADMIN, SUPER_ADMIN (role re-read from the DB; EDITOR has no access to finances).
 * Changes (monthly fee, paid / unpaid month): ADMIN / SUPER_ADMIN only (adminWriteAuth); a CEO is read-only.
 * No AI-tutor conversation texts are exposed here.
 */

const READ_ROLES = new Set(['CEO', 'ADMIN', 'SUPER_ADMIN']);
const DONE_ATTEMPT = ['COMPLETED', 'TIMED_OUT', 'GRADED'] as const;
const METHODS = new Set(['cash', 'card', 'transfer', 'other']);
const MAX_AMOUNT = 1_000_000;
const NOTE_MAX = 500;

async function ceoReadAuth(request: FastifyRequest, reply: FastifyReply) {
  try {
    await request.jwtVerify();
  } catch {
    return reply.status(401).send({ success: false, message: 'Unauthorized' });
  }
  if (request.user.type !== 'admin') {
    return reply.status(403).send({ success: false, message: 'Admin access required' });
  }
  const user = await request.server.prisma.user.findUnique({
    where: { id: request.user.id },
    select: { role: true, isActive: true, mustChangePassword: true },
  });
  if (!user || !user.isActive || !READ_ROLES.has(user.role)) {
    return reply.status(403).send({ success: false, message: 'CEO, ADMIN or SUPER_ADMIN role required' });
  }
  if (user.mustChangePassword) {
    return reply.status(403).send({ success: false, code: 'PASSWORD_CHANGE_REQUIRED', message: 'Password change required' });
  }
}

const round1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);
const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
const str = (v: unknown, max = 64) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : undefined);

const key = (studentId: string, courseId: string) => `${studentId}|${courseId}`;

interface GradeStat {
  quizAvg: number | null; quizzesDone: number; quizzesPassed: number; quizzesTotal: number;
  assignmentAvg: number | null; assignmentsSubmitted: number; assignmentsGraded: number; assignmentsTotal: number; assignmentsOverdue: number;
  journalAvg: number | null; journalCount: number; overall: number | null;
}

interface TimeStat {
  /** active + passive seconds in the period */
  totalSeconds: number; activeSeconds: number;
  /** web = total − mobile (time of rows written before the split counts as web, see unsplitSeconds) */
  webSeconds: number; mobileSeconds: number; unsplitSeconds: number;
  activeDays: number; avgMinutesPerDay: number | null;
  lastSeenAt: Date | null; lastWebAt: Date | null; lastMobileAt: Date | null;
}

const courseSelect = { id: true, titleAz: true, titleRu: true, titleEn: true, price: true, isActive: true } as const;
const groupSelect = { id: true, name: true, isDefault: true, startDate: true, endDate: true } as const;

export async function ceoRoutes(server: FastifyInstance) {
  const prisma = server.prisma;

  /** Enrollments of real students, optionally filtered by course / group / status / student / search. */
  async function enrollments(q: Record<string, string | undefined>) {
    const where: Prisma.StudentCourseWhereInput = {
      // TODO isTest: realStudentWhere() excludes test students once Student.isTest exists
      student: { ...realStudentWhere(), ...(q.search ? {
        OR: [
          { name: { contains: q.search, mode: 'insensitive' } },
          { email: { contains: q.search, mode: 'insensitive' } },
          { phone: { contains: q.search } },
        ],
      } : {}) },
    };
    if (str(q.courseId)) where.courseId = q.courseId;
    if (str(q.studentId)) where.studentId = q.studentId;
    // groupId=none → enrollments without a group
    if (q.groupId === 'none') where.groupId = null;
    else if (str(q.groupId)) where.groupId = q.groupId;
    if (q.status === 'ACTIVE' || q.status === 'COMPLETED' || q.status === 'DROPPED') where.status = q.status;
    else if (q.status !== 'all') where.status = 'ACTIVE';
    return prisma.studentCourse.findMany({
      where,
      select: {
        studentId: true, courseId: true, status: true, startDate: true, endDate: true, monthlyFee: true, groupId: true,
        student: { select: { id: true, name: true, email: true, phone: true, isActive: true } },
        course: { select: courseSelect },
        group: { select: groupSelect },
        payments: { select: { month: true, amount: true, paidAt: true, method: true, note: true }, orderBy: { month: 'asc' } },
      },
      orderBy: [{ student: { name: 'asc' } }],
    });
  }

  type Enr = Awaited<ReturnType<typeof enrollments>>[number];

  function enrollmentView(e: Enr, now: Date) {
    return {
      courseId: e.courseId,
      course: { id: e.course.id, titleAz: e.course.titleAz, titleRu: e.course.titleRu, titleEn: e.course.titleEn },
      group: e.group && !e.group.isDefault ? { id: e.group.id, name: e.group.name } : null,
      status: e.status,
      startDate: e.startDate,
      endDate: e.endDate,
      ...enrollmentPayments(e, e.payments, now),
    };
  }

  /** Students with their enrollments (payment state per enrollment). */
  function byStudent(rows: Enr[], now: Date) {
    const map = new Map<string, { student: Enr['student']; enrollments: ReturnType<typeof enrollmentView>[]; debtAmount: number; debtMonths: number }>();
    for (const e of rows) {
      let s = map.get(e.studentId);
      if (!s) { s = { student: e.student, enrollments: [], debtAmount: 0, debtMonths: 0 }; map.set(e.studentId, s); }
      const v = enrollmentView(e, now);
      s.enrollments.push(v);
      s.debtAmount = Math.round((s.debtAmount + v.debtAmount) * 100) / 100;
      s.debtMonths += v.debtMonths.length;
    }
    return [...map.values()];
  }

  // ==========================================
  // READ (CEO / ADMIN / SUPER_ADMIN)
  // ==========================================

  // GET /filters — courses and groups for the filter pickers
  server.get('/filters', { preHandler: [ceoReadAuth] }, async (_request, reply) => {
    const courses = await prisma.course.findMany({
      where: { students: { some: {} } },
      select: { id: true, titleAz: true, titleRu: true, titleEn: true, groups: { where: { isDefault: false }, select: { id: true, name: true }, orderBy: { createdAt: 'asc' } } },
      orderBy: { order: 'asc' },
    });
    return reply.send({ success: true, data: { courses } });
  });

  // GET /overview — headline numbers
  server.get('/overview', { preHandler: [ceoReadAuth] }, async (_request, reply) => {
    const now = new Date();
    const cur = currentMonth(now);
    const rows = await enrollments({});
    const students = byStudent(rows, now);
    let expectedThisMonth = 0;
    let paidThisMonth = 0;
    let paidCountThisMonth = 0;
    let dueCountThisMonth = 0;
    let debtTotal = 0;
    for (const s of students) {
      for (const e of s.enrollments) {
        debtTotal += e.debtAmount;
        const m = e.months.find((x) => x.month === cur);
        if (m?.due) {
          dueCountThisMonth++;
          expectedThisMonth += e.monthlyFee || 0;
          if (m.paid) { paidCountThisMonth++; paidThisMonth += m.amount || 0; }
        }
      }
    }
    const debtors = students
      .filter((s) => s.debtAmount > 0 || s.debtMonths > 0)
      .sort((a, b) => b.debtAmount - a.debtAmount || b.debtMonths - a.debtMonths)
      .slice(0, 10)
      .map((s) => ({ student: s.student, debtAmount: s.debtAmount, debtMonths: s.debtMonths }));

    const perCourse = new Map<string, { course: Enr['course']; students: number }>();
    for (const e of rows) {
      const c = perCourse.get(e.courseId) || { course: e.course, students: 0 };
      c.students++;
      perCourse.set(e.courseId, c);
    }

    const today = bakuDateString(now);
    const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
    const lessonsToday = await prisma.schedule.count({ where: { isActive: true, dayOfWeek: dow } });
    const lessonsWeek = await prisma.schedule.count({ where: { isActive: true } });

    return reply.send({
      success: true,
      data: {
        month: cur,
        activeStudents: students.length,
        activeEnrollments: rows.length,
        expectedThisMonth: Math.round(expectedThisMonth * 100) / 100,
        paidThisMonth: Math.round(paidThisMonth * 100) / 100,
        dueCountThisMonth,
        paidCountThisMonth,
        debtTotal: Math.round(debtTotal * 100) / 100,
        debtorsCount: students.filter((s) => s.debtMonths > 0).length,
        debtors,
        courses: [...perCourse.values()].map((c) => ({
          course: { id: c.course.id, titleAz: c.course.titleAz, titleRu: c.course.titleRu, titleEn: c.course.titleEn },
          students: c.students,
        })),
        lessonsToday,
        lessonsWeek,
      },
    });
  });

  // GET /students?courseId=&groupId=&status=ACTIVE|COMPLETED|DROPPED|all&search=&debt=1&studentId=
  server.get('/students', { preHandler: [ceoReadAuth] }, async (request, reply) => {
    const q = request.query as Record<string, string | undefined>;
    const now = new Date();
    let list = byStudent(await enrollments({ ...q, search: str(q.search, 100) }), now);
    if (q.debt === '1') list = list.filter((s) => s.debtMonths > 0);
    return reply.send({ success: true, data: { month: currentMonth(now), students: list } });
  });

  /**
   * Success of each enrollment (student × course), all time: best attempt of each quiz, graded assignments,
   * journal grades and their average = overall (0-100). Shared by /grades and /activity.
   */
  async function gradeStats(rows: Array<{ studentId: string; courseId: string }>, now: Date = new Date()) {
    const studentIds = [...new Set(rows.map((r) => r.studentId))];
    const courseIds = [...new Set(rows.map((r) => r.courseId))];
    const [attempts, submissions, grades, assignmentCounts, quizCounts, overdueAssignments] = await Promise.all([
      prisma.quizAttempt.findMany({
        where: { studentId: { in: studentIds }, status: { in: [...DONE_ATTEMPT] }, score: { not: null }, quiz: { courseId: { in: courseIds }, kind: { not: 'PRACTICE' } } },
        select: { studentId: true, quizId: true, score: true, quiz: { select: { courseId: true, passingScore: true } } },
      }),
      prisma.assignmentSubmission.findMany({
        where: { studentId: { in: studentIds }, assignment: { courseId: { in: courseIds } }, status: { not: 'NOT_SUBMITTED' } },
        select: { studentId: true, assignmentId: true, grade: true, assignment: { select: { courseId: true, maxScore: true } } },
      }),
      prisma.grade.findMany({
        where: { studentId: { in: studentIds }, courseId: { in: courseIds } },
        select: { studentId: true, courseId: true, value: true, maxValue: true },
      }),
      prisma.assignment.groupBy({ by: ['courseId'], where: { courseId: { in: courseIds }, isActive: true }, _count: { _all: true } }),
      prisma.quiz.groupBy({ by: ['courseId'], where: { courseId: { in: courseIds }, isActive: true, isPublished: true, kind: { not: 'PRACTICE' } }, _count: { _all: true } }),
      prisma.assignment.findMany({
        where: { courseId: { in: courseIds }, isActive: true, dueDate: { lt: now } },
        select: { id: true, courseId: true },
      }),
    ]);

    const bestQuiz = new Map<string, Map<string, { score: number; pass: number }>>();
    for (const a of attempts) {
      const k = key(a.studentId, a.quiz.courseId);
      const m = bestQuiz.get(k) || new Map<string, { score: number; pass: number }>();
      const prev = m.get(a.quizId)?.score ?? 0;
      m.set(a.quizId, { score: Math.max(prev, a.score ?? 0), pass: a.quiz.passingScore || DEFAULT_PASS });
      bestQuiz.set(k, m);
    }
    const subs = new Map<string, { submitted: number; graded: number[]; ids: Set<string> }>();
    for (const s of submissions) {
      const k = key(s.studentId, s.assignment.courseId);
      const v = subs.get(k) || { submitted: 0, graded: [], ids: new Set<string>() };
      v.submitted++;
      v.ids.add(s.assignmentId);
      if (s.grade !== null && s.assignment.maxScore > 0) v.graded.push(Math.min(100, (s.grade / s.assignment.maxScore) * 100));
      subs.set(k, v);
    }
    const pastDue = new Map<string, string[]>();
    for (const a of overdueAssignments) pastDue.set(a.courseId, [...(pastDue.get(a.courseId) || []), a.id]);
    const journal = new Map<string, number[]>();
    for (const g of grades) {
      if (!(g.maxValue > 0)) continue;
      const k = key(g.studentId, g.courseId);
      journal.set(k, [...(journal.get(k) || []), Math.min(100, (g.value / g.maxValue) * 100)]);
    }
    const aCount = new Map(assignmentCounts.map((x) => [x.courseId, x._count._all]));
    const qCount = new Map(quizCounts.map((x) => [x.courseId, x._count._all]));

    const out = new Map<string, GradeStat>();
    for (const e of rows) {
      const k = key(e.studentId, e.courseId);
      const best = [...(bestQuiz.get(k)?.values() || [])];
      const quizScores = best.map((b) => b.score);
      const sub = subs.get(k) || { submitted: 0, graded: [], ids: new Set<string>() };
      const j = journal.get(k) || [];
      const quizAvg = avg(quizScores);
      const assignmentAvg = avg(sub.graded);
      const journalAvg = avg(j);
      const parts = [quizAvg, assignmentAvg, journalAvg].filter((x): x is number => x !== null);
      out.set(k, {
        quizAvg: round1(quizAvg),
        quizzesDone: quizScores.length,
        quizzesPassed: best.filter((b) => b.score >= b.pass).length,
        quizzesTotal: qCount.get(e.courseId) || 0,
        assignmentAvg: round1(assignmentAvg),
        assignmentsSubmitted: sub.submitted,
        assignmentsGraded: sub.graded.length,
        assignmentsTotal: aCount.get(e.courseId) || 0,
        assignmentsOverdue: (pastDue.get(e.courseId) || []).filter((id) => !sub.ids.has(id)).length,
        journalAvg: round1(journalAvg),
        journalCount: j.length,
        overall: round1(avg(parts)),
      });
    }
    return out;
  }

  // GET /grades?courseId=&groupId=&search= — per student per course: quizzes, assignments, journal, overall (0-100)
  server.get('/grades', { preHandler: [ceoReadAuth] }, async (request, reply) => {
    const q = request.query as Record<string, string | undefined>;
    const rows = await enrollments({ ...q, search: str(q.search, 100) });
    if (!rows.length) return reply.send({ success: true, data: [] });
    const stats = await gradeStats(rows);
    const data = rows.map((e) => {
      const { quizzesPassed: _p, assignmentsOverdue: _o, ...s } = stats.get(key(e.studentId, e.courseId))!;
      return {
        student: e.student,
        course: { id: e.course.id, titleAz: e.course.titleAz, titleRu: e.course.titleRu, titleEn: e.course.titleEn },
        group: e.group && !e.group.isDefault ? { id: e.group.id, name: e.group.name } : null,
        ...s,
      };
    });
    return reply.send({ success: true, data });
  });

  // ==========================================
  // STUDENT ACTIVITY (time on the website / in the app, progress, grades, attendance)
  // ==========================================

  /** Lessons opened for the student's group (published) vs completed, per enrollment. Read-only (no lazy group rows). */
  async function lessonStats(rows: Array<{ studentId: string; courseId: string; groupId: string | null; group: { id: string; isDefault?: boolean } | null }>) {
    // Without a (real) group nothing is open for the student
    const groupOf = (e: (typeof rows)[number]) => (e.groupId && e.group && !e.group.isDefault ? e.groupId : null);
    const groupIds = [...new Set(rows.map(groupOf).filter((g): g is string => !!g))];
    const opened = await prisma.groupLesson.findMany({
      where: { groupId: { in: groupIds }, openedAt: { not: null }, lesson: { isPublished: true } },
      select: { groupId: true, lessonId: true },
    });
    const openBy = new Map<string, Set<string>>();
    for (const o of opened) openBy.set(o.groupId, (openBy.get(o.groupId) || new Set()).add(o.lessonId));
    const allOpen = [...new Set(opened.map((o) => o.lessonId))];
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
      const gid = groupOf(e);
      const open = (gid && openBy.get(gid)) || new Set<string>();
      const mine = doneBy.get(e.studentId) || new Set<string>();
      const completed = [...open].filter((id) => mine.has(id)).length;
      out.set(key(e.studentId, e.courseId), { opened: open.size, completed, percent: open.size ? Math.round((completed / open.size) * 100) : null });
    }
    return out;
  }

  /** Time per student in the period + last visit (web / app). Rows before the split count as web. */
  async function timeStats(studentIds: string[], range: Period) {
    const [sums, last] = await Promise.all([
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
    ]);
    const out = new Map<string, TimeStat>();
    for (const id of studentIds) {
      out.set(id, { totalSeconds: 0, activeSeconds: 0, webSeconds: 0, mobileSeconds: 0, unsplitSeconds: 0, activeDays: 0, avgMinutesPerDay: null, lastSeenAt: null, lastWebAt: null, lastMobileAt: null });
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

  const SORTS = new Set(['name', 'time', 'attendance', 'overall', 'risk', 'lastSeen']);

  // GET /activity?period=7d|30d|90d|all|custom&from=&to=&courseId=&groupId=&status=&search=&sort=
  // One row per student (real students only); success / attendance also per course in `courses`.
  // Time and attendance are for the period; lessons, quizzes, assignments and overall are cumulative (as /grades).
  server.get('/activity', { preHandler: [ceoReadAuth] }, async (request, reply) => {
    const q = request.query as Record<string, string | undefined>;
    const now = new Date();
    const range = parsePeriod(q, now);
    const rows = await enrollments({ ...q, search: str(q.search, 100) });
    const emptySummary = { students: 0, activeStudents: 0, totalSeconds: 0, webSeconds: 0, mobileSeconds: 0, unsplitSeconds: 0, attendancePercent: null, atRisk: 0 };
    if (!rows.length) return reply.send({ success: true, data: { range, summary: emptySummary, students: [] } });

    const studentIds = [...new Set(rows.map((r) => r.studentId))];
    const courseIds = [...new Set(rows.map((r) => r.courseId))];
    const [grades, lessons, time, att] = await Promise.all([
      gradeStats(rows, now),
      lessonStats(rows),
      timeStats(studentIds, range),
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

    const byStudentId = new Map<string, Enr[]>();
    for (const e of rows) byStudentId.set(e.studentId, [...(byStudentId.get(e.studentId) || []), e]);

    const summaryAtt = emptyAttendance();
    let students = [...byStudentId.values()].map((list) => {
      const st = list[0].student;
      const courses = list.map((e) => {
        const k = key(e.studentId, e.courseId);
        const g = grades.get(k)!;
        const a = attBy.get(k) || emptyAttendance();
        a.percent = attendancePercent(a);
        return {
          course: { id: e.course.id, titleAz: e.course.titleAz, titleRu: e.course.titleRu, titleEn: e.course.titleEn },
          group: e.group && !e.group.isDefault ? { id: e.group.id, name: e.group.name } : null,
          status: e.status,
          lessons: lessons.get(k)!,
          ...g,
          attendance: a,
        };
      });
      const sum = (f: (c: (typeof courses)[number]) => number) => courses.reduce((s, c) => s + f(c), 0);
      const wavg = (f: (c: (typeof courses)[number]) => number | null, w: (c: (typeof courses)[number]) => number) => {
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
      const overallParts = courses.map((c) => c.overall).filter((x): x is number => x !== null);
      const overall = round1(avg(overallParts));
      const assignmentsOverdue = sum((c) => c.assignmentsOverdue);
      const t = time.get(st.id)!;
      return {
        student: { id: st.id, name: st.name, email: st.email, phone: st.phone, isActive: st.isActive },
        courses,
        time: t,
        lessons: { opened, completed, percent: opened ? Math.round((completed / opened) * 100) : null },
        quizzes: { avg: wavg((c) => c.quizAvg, (c) => c.quizzesDone), done: sum((c) => c.quizzesDone), passed: sum((c) => c.quizzesPassed), total: sum((c) => c.quizzesTotal) },
        assignments: {
          avg: wavg((c) => c.assignmentAvg, (c) => c.assignmentsGraded),
          submitted: sum((c) => c.assignmentsSubmitted), total: sum((c) => c.assignmentsTotal), overdue: assignmentsOverdue,
        },
        overall,
        attendance,
        risk: riskOf({ lastSeenAt: t.lastSeenAt, attendancePercent: attendance.percent, overall, overdue: assignmentsOverdue }, now),
      };
    });

    const sort = q.sort && SORTS.has(q.sort) ? q.sort : 'name';
    const riskRank = { high: 2, medium: 1, ok: 0 } as const;
    const nullLast = (v: number | null, dir: 1 | -1) => (v === null ? Infinity : v * dir);
    if (sort === 'time') students.sort((a, b) => b.time.totalSeconds - a.time.totalSeconds);
    else if (sort === 'attendance') students.sort((a, b) => nullLast(a.attendance.percent, 1) - nullLast(b.attendance.percent, 1));
    else if (sort === 'overall') students.sort((a, b) => nullLast(a.overall, 1) - nullLast(b.overall, 1));
    else if (sort === 'risk') students.sort((a, b) => riskRank[b.risk.level] - riskRank[a.risk.level] || b.risk.reasons.length - a.risk.reasons.length);
    else if (sort === 'lastSeen') students.sort((a, b) => (b.time.lastSeenAt?.getTime() ?? 0) - (a.time.lastSeenAt?.getTime() ?? 0));
    students = students.slice(0, 2000);

    const summary = {
      students: students.length,
      activeStudents: students.filter((s) => s.time.totalSeconds > 0).length,
      totalSeconds: students.reduce((s, x) => s + x.time.totalSeconds, 0),
      webSeconds: students.reduce((s, x) => s + x.time.webSeconds, 0),
      mobileSeconds: students.reduce((s, x) => s + x.time.mobileSeconds, 0),
      unsplitSeconds: students.reduce((s, x) => s + x.time.unsplitSeconds, 0),
      attendancePercent: attendancePercent(summaryAtt),
      atRisk: students.filter((s) => s.risk.level !== 'ok').length,
    };
    return reply.send({ success: true, data: { range, summary, students } });
  });

  // GET /activity/:studentId?courseId=&period=&from=&to= — daily series (web / app minutes, quizzes, assignments,
  // attendance marks) + the student's quizzes, assignments and attendance for the detail view.
  server.get('/activity/:studentId', { preHandler: [ceoReadAuth] }, async (request, reply) => {
    const { studentId } = request.params as { studentId: string };
    const q = request.query as Record<string, string | undefined>;
    const now = new Date();
    const rows = await enrollments({ studentId, courseId: str(q.courseId), status: 'all' });
    if (!rows.length) return reply.status(404).send({ success: false, message: 'Student not found' });
    const courseIds = rows.map((r) => r.courseId);
    const range = parsePeriod(q, now);

    const [activity, attempts, quizzes, assignments, attendance] = await Promise.all([
      prisma.studentActivity.findMany({
        where: { studentId, date: dateColumnRange(range) },
        select: { date: true, activeSeconds: true, passiveSeconds: true, webSeconds: true, mobileSeconds: true },
        orderBy: { date: 'asc' },
      }),
      prisma.quizAttempt.findMany({
        where: { studentId, status: { in: [...DONE_ATTEMPT] }, quiz: { courseId: { in: courseIds }, kind: { not: 'PRACTICE' } } },
        select: { quizId: true, score: true, completedAt: true, startedAt: true },
      }),
      prisma.quiz.findMany({
        where: { courseId: { in: courseIds }, isActive: true, isPublished: true, kind: { not: 'PRACTICE' } },
        select: { id: true, title: true, courseId: true, passingScore: true, kind: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.assignment.findMany({
        where: { courseId: { in: courseIds }, isActive: true },
        select: {
          id: true, title: true, courseId: true, dueDate: true, maxScore: true,
          submissions: { where: { studentId }, select: { status: true, grade: true, submittedAt: true }, take: 1 },
        },
        orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
      }),
      prisma.attendance.findMany({
        where: { studentId, courseId: { in: courseIds }, date: timeRange(range) },
        select: { date: true, status: true, courseId: true },
        orderBy: { date: 'asc' },
      }),
    ]);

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
      const at = a.completedAt || a.startedAt;
      const d = days.get(bakuDateString(at));
      if (d) d.quizzes++;
    }
    for (const a of assignments) {
      const at = a.submissions[0]?.submittedAt;
      const d = at ? days.get(bakuDateString(at)) : undefined;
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

    const st = rows[0].student;
    return reply.send({
      success: true,
      data: {
        range,
        student: { id: st.id, name: st.name, email: st.email, phone: st.phone, isActive: st.isActive },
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
          const s = a.submissions[0];
          const submitted = !!s && s.status !== 'NOT_SUBMITTED';
          return {
            id: a.id, title: a.title, courseId: a.courseId, dueDate: a.dueDate, maxScore: a.maxScore,
            status: submitted ? s!.status : 'NOT_SUBMITTED',
            submittedAt: s?.submittedAt || null,
            grade: s?.grade ?? null,
            percent: s?.grade != null && a.maxScore > 0 ? round1(Math.min(100, (s.grade / a.maxScore) * 100)) : null,
            overdue: !submitted && !!a.dueDate && a.dueDate < now,
          };
        }),
        attendance: attendance.map((a) => ({ date: bakuDateString(a.date), status: a.status, courseId: a.courseId })),
      },
    });
  });

  // GET /schedule?from=YYYY-MM-DD&days=7&courseId= — weekly schedule expanded into dated lessons
  server.get('/schedule', { preHandler: [ceoReadAuth] }, async (request, reply) => {
    const q = request.query as Record<string, string | undefined>;
    const from = q.from && /^\d{4}-\d{2}-\d{2}$/.test(q.from) && !Number.isNaN(Date.parse(q.from)) ? q.from : bakuDateString();
    const days = Math.min(31, Math.max(1, Number(q.days) || 7));
    const schedules = await prisma.schedule.findMany({
      where: { isActive: true, ...(str(q.courseId) ? { courseId: q.courseId } : {}) },
      select: {
        id: true, dayOfWeek: true, startTime: true, endTime: true, room: true,
        course: { select: { id: true, titleAz: true, titleRu: true, titleEn: true } },
        teacher: { select: { id: true, nameAz: true, nameRu: true, nameEn: true } },
      },
      orderBy: [{ startTime: 'asc' }],
    });
    const courseIds = [...new Set(schedules.map((s) => s.course.id))];
    const today = new Date(`${bakuDateString()}T00:00:00Z`);
    const [groups, counts] = await Promise.all([
      prisma.group.findMany({
        where: { courseId: { in: courseIds }, isDefault: false, OR: [{ endDate: null }, { endDate: { gte: today } }] },
        select: { id: true, name: true, courseId: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.studentCourse.groupBy({
        by: ['courseId'],
        // TODO isTest: count real students only (realStudentWhere())
        where: { courseId: { in: courseIds }, status: 'ACTIVE', student: realStudentWhere() },
        _count: { _all: true },
      }),
    ]);
    const groupsBy = new Map<string, { id: string; name: string }[]>();
    for (const g of groups) groupsBy.set(g.courseId, [...(groupsBy.get(g.courseId) || []), { id: g.id, name: g.name }]);
    const countBy = new Map(counts.map((c) => [c.courseId, c._count._all]));

    const start = new Date(`${from}T00:00:00Z`);
    const out: Array<{ date: string; dayOfWeek: number; lessons: unknown[] }> = [];
    for (let i = 0; i < days; i++) {
      const d = new Date(start.getTime() + i * 86400_000);
      const dow = d.getUTCDay();
      out.push({
        date: d.toISOString().slice(0, 10),
        dayOfWeek: dow,
        lessons: schedules.filter((s) => s.dayOfWeek === dow).map((s) => ({
          id: s.id, startTime: s.startTime, endTime: s.endTime, room: s.room, course: s.course, teacher: s.teacher,
          groups: groupsBy.get(s.course.id) || [],
          students: countBy.get(s.course.id) || 0,
        })),
      });
    }
    return reply.send({ success: true, data: { from, days: out } });
  });

  // ==========================================
  // WRITE (ADMIN / SUPER_ADMIN)
  // ==========================================

  async function enrollmentOr404(studentId: string, courseId: string, reply: FastifyReply) {
    const e = await prisma.studentCourse.findUnique({
      where: { studentId_courseId: { studentId, courseId } },
      select: { studentId: true, courseId: true, monthlyFee: true },
    });
    if (!e) reply.status(404).send({ success: false, message: 'Enrollment not found' });
    return e;
  }

  function journal(request: FastifyRequest, event: string, metadata: Record<string, unknown>) {
    auditLog(prisma, request, { event, userId: request.user.id, userType: request.user.type, metadata });
  }

  const parseAmount = (v: unknown): number | null | 'invalid' => {
    if (v === null || v === '' || v === undefined) return null;
    const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(',', '.')) : NaN;
    if (!Number.isFinite(n) || n < 0 || n > MAX_AMOUNT) return 'invalid';
    return Math.round(n * 100) / 100;
  };

  // PUT /enrollments/:studentId/:courseId/fee { monthlyFee: number | null }  (null = use the course price)
  server.put('/enrollments/:studentId/:courseId/fee', { preHandler: [adminWriteAuth] }, async (request, reply) => {
    const { studentId, courseId } = request.params as { studentId: string; courseId: string };
    const fee = parseAmount((request.body as any)?.monthlyFee);
    if (fee === 'invalid') return reply.status(400).send({ success: false, message: 'monthlyFee must be a number between 0 and 1000000, or null' });
    const e = await enrollmentOr404(studentId, courseId, reply);
    if (!e) return;
    await prisma.studentCourse.update({
      where: { studentId_courseId: { studentId, courseId } },
      data: { monthlyFee: fee === null ? null : new Prisma.Decimal(fee) },
    });
    journal(request, 'PAYMENT_FEE_SET', { studentId, courseId, from: e.monthlyFee === null ? null : Number(e.monthlyFee), to: fee });
    return reply.send({ success: true, data: { monthlyFee: fee } });
  });

  // PUT /payments/:studentId/:courseId/:month { amount?, paidAt?, method?, note? } — mark the month paid (upsert)
  server.put('/payments/:studentId/:courseId/:month', { preHandler: [adminWriteAuth] }, async (request, reply) => {
    const { studentId, courseId, month } = request.params as { studentId: string; courseId: string; month: string };
    if (!MONTH_RE.test(month)) return reply.status(400).send({ success: false, message: 'month must be YYYY-MM' });
    const body = (request.body || {}) as { amount?: unknown; paidAt?: unknown; method?: unknown; note?: unknown };
    const e = await prisma.studentCourse.findUnique({
      where: { studentId_courseId: { studentId, courseId } },
      select: { monthlyFee: true, course: { select: { price: true } } },
    });
    if (!e) return reply.status(404).send({ success: false, message: 'Enrollment not found' });

    let amount = parseAmount(body.amount);
    if (amount === 'invalid') return reply.status(400).send({ success: false, message: 'amount must be a number between 0 and 1000000' });
    if (amount === null) {
      const fee = e.monthlyFee ?? e.course.price;
      if (fee === null) return reply.status(400).send({ success: false, message: 'amount is required (no monthly fee set)' });
      amount = Number(fee);
    }
    let paidAt = new Date();
    if (body.paidAt !== undefined && body.paidAt !== null && body.paidAt !== '') {
      const d = typeof body.paidAt === 'string' ? new Date(body.paidAt) : new Date(NaN);
      if (Number.isNaN(d.getTime())) return reply.status(400).send({ success: false, message: 'paidAt must be a date' });
      paidAt = d;
    }
    const method = typeof body.method === 'string' && METHODS.has(body.method) ? body.method : null;
    const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, NOTE_MAX) : null;

    const data = { amount: new Prisma.Decimal(amount), paidAt, method, note };
    const existing = await prisma.payment.findUnique({ where: { studentId_courseId_month: { studentId, courseId, month } }, select: { amount: true } });
    const p = await prisma.payment.upsert({
      where: { studentId_courseId_month: { studentId, courseId, month } },
      create: { studentId, courseId, month, createdById: request.user.id, ...data },
      update: data,
      select: { month: true, amount: true, paidAt: true, method: true, note: true },
    });
    journal(request, existing ? 'PAYMENT_UPDATE' : 'PAYMENT_SET', {
      studentId, courseId, month, amount, method, previousAmount: existing ? Number(existing.amount) : undefined,
    });
    return reply.send({ success: true, data: { ...p, amount: Number(p.amount) } });
  });

  // DELETE /payments/:studentId/:courseId/:month — mark the month unpaid
  server.delete('/payments/:studentId/:courseId/:month', { preHandler: [adminWriteAuth] }, async (request, reply) => {
    const { studentId, courseId, month } = request.params as { studentId: string; courseId: string; month: string };
    if (!MONTH_RE.test(month)) return reply.status(400).send({ success: false, message: 'month must be YYYY-MM' });
    const existing = await prisma.payment.findUnique({
      where: { studentId_courseId_month: { studentId, courseId, month } },
      select: { id: true, amount: true, paidAt: true, method: true },
    });
    if (!existing) return reply.status(404).send({ success: false, message: 'Payment not found' });
    await prisma.payment.delete({ where: { id: existing.id } });
    journal(request, 'PAYMENT_DELETE', {
      studentId, courseId, month, amount: Number(existing.amount), paidAt: existing.paidAt, method: existing.method,
    });
    return reply.send({ success: true });
  });
}
