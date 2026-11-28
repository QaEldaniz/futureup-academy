import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { Prisma } from '@prisma/client';
import { adminWriteAuth } from '../middleware/auth.middleware.js';
import { auditLog } from '../utils/audit.js';
import { bakuDateString } from '../utils/activity.js';
import { realStudentWhere } from '../utils/real-students.js';
import { enrollmentPayments, currentMonth, MONTH_RE } from '../utils/payments.js';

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
    if (str(q.groupId)) where.groupId = q.groupId!.startsWith('default-') ? null : q.groupId;
    if (q.groupId?.startsWith('default-')) where.courseId = q.groupId.slice('default-'.length);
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

  // GET /grades?courseId=&groupId=&search= — per student per course: quizzes, assignments, journal, overall (0-100)
  server.get('/grades', { preHandler: [ceoReadAuth] }, async (request, reply) => {
    const q = request.query as Record<string, string | undefined>;
    const rows = await enrollments({ ...q, search: str(q.search, 100) });
    const studentIds = [...new Set(rows.map((r) => r.studentId))];
    const courseIds = [...new Set(rows.map((r) => r.courseId))];
    if (!rows.length) return reply.send({ success: true, data: [] });

    const [attempts, submissions, grades, assignmentCounts, quizCounts] = await Promise.all([
      prisma.quizAttempt.findMany({
        where: { studentId: { in: studentIds }, status: { in: [...DONE_ATTEMPT] }, score: { not: null }, quiz: { courseId: { in: courseIds }, kind: { not: 'PRACTICE' } } },
        select: { studentId: true, quizId: true, score: true, quiz: { select: { courseId: true } } },
      }),
      prisma.assignmentSubmission.findMany({
        where: { studentId: { in: studentIds }, assignment: { courseId: { in: courseIds } }, status: { not: 'NOT_SUBMITTED' } },
        select: { studentId: true, grade: true, assignment: { select: { courseId: true, maxScore: true } } },
      }),
      prisma.grade.findMany({
        where: { studentId: { in: studentIds }, courseId: { in: courseIds } },
        select: { studentId: true, courseId: true, value: true, maxValue: true },
      }),
      prisma.assignment.groupBy({ by: ['courseId'], where: { courseId: { in: courseIds }, isActive: true }, _count: { _all: true } }),
      prisma.quiz.groupBy({ by: ['courseId'], where: { courseId: { in: courseIds }, isActive: true, isPublished: true, kind: { not: 'PRACTICE' } }, _count: { _all: true } }),
    ]);

    const key = (s: string, c: string) => `${s}|${c}`;
    const bestQuiz = new Map<string, Map<string, number>>();
    for (const a of attempts) {
      const k = key(a.studentId, a.quiz.courseId);
      const m = bestQuiz.get(k) || new Map<string, number>();
      m.set(a.quizId, Math.max(m.get(a.quizId) ?? 0, a.score ?? 0));
      bestQuiz.set(k, m);
    }
    const subs = new Map<string, { submitted: number; graded: number[] }>();
    for (const s of submissions) {
      const k = key(s.studentId, s.assignment.courseId);
      const v = subs.get(k) || { submitted: 0, graded: [] };
      v.submitted++;
      if (s.grade !== null && s.assignment.maxScore > 0) v.graded.push(Math.min(100, (s.grade / s.assignment.maxScore) * 100));
      subs.set(k, v);
    }
    const journal = new Map<string, number[]>();
    for (const g of grades) {
      if (!(g.maxValue > 0)) continue;
      const k = key(g.studentId, g.courseId);
      journal.set(k, [...(journal.get(k) || []), Math.min(100, (g.value / g.maxValue) * 100)]);
    }
    const aCount = new Map(assignmentCounts.map((x) => [x.courseId, x._count._all]));
    const qCount = new Map(quizCounts.map((x) => [x.courseId, x._count._all]));

    const data = rows.map((e) => {
      const k = key(e.studentId, e.courseId);
      const quizScores = [...(bestQuiz.get(k)?.values() || [])];
      const sub = subs.get(k) || { submitted: 0, graded: [] };
      const j = journal.get(k) || [];
      const quizAvg = avg(quizScores);
      const assignmentAvg = avg(sub.graded);
      const journalAvg = avg(j);
      const parts = [quizAvg, assignmentAvg, journalAvg].filter((x): x is number => x !== null);
      return {
        student: e.student,
        course: { id: e.course.id, titleAz: e.course.titleAz, titleRu: e.course.titleRu, titleEn: e.course.titleEn },
        group: e.group && !e.group.isDefault ? { id: e.group.id, name: e.group.name } : null,
        quizAvg: round1(quizAvg),
        quizzesDone: quizScores.length,
        quizzesTotal: qCount.get(e.courseId) || 0,
        assignmentAvg: round1(assignmentAvg),
        assignmentsSubmitted: sub.submitted,
        assignmentsGraded: sub.graded.length,
        assignmentsTotal: aCount.get(e.courseId) || 0,
        journalAvg: round1(journalAvg),
        journalCount: j.length,
        overall: round1(avg(parts)),
      };
    });
    return reply.send({ success: true, data });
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
