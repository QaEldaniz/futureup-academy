import { FastifyInstance } from 'fastify';
import { adminAuth } from '../middleware/auth.middleware.js';
import { activitySummaryFor, bakuDayOffset, asApMap } from '../utils/activity.js';
import { courseProgressMap, effectiveGroupId, lessonNumbers, REAL_STUDENT } from '../utils/lesson-access.js';

/**
 * Admin course overview (/admin/courses/[id]). Registered under /api/admin/course-overview.
 * Read-only aggregates for every admin role; changes go through the existing endpoints
 * (group lessons: /api/teacher/courses/:courseId/lesson-groups/*, groups: /api/admin/groups/*).
 */

const DONE_ATTEMPT = ['COMPLETED', 'TIMED_OUT', 'GRADED'] as const;

export async function courseOverviewRoutes(server: FastifyInstance) {
  server.addHook('preHandler', adminAuth);

  async function courseOr404(courseId: string, reply: any) {
    const course = await server.prisma.course.findUnique({
      where: { id: courseId },
      select: {
        id: true, slug: true, titleAz: true, titleRu: true, titleEn: true, image: true, level: true, isActive: true,
        teachers: { where: { teacher: { isTest: false } }, select: { teacher: { select: { id: true, nameAz: true, nameRu: true, nameEn: true } } } },
      },
    });
    if (!course) reply.status(404).send({ success: false, message: 'Course not found' });
    return course;
  }

  // GET /:courseId — header: course, counts, viewer role
  server.get('/:courseId', async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    const course = await courseOr404(courseId, reply);
    if (!course) return;
    const [students, activeStudents, lessons, published, quizzes, assignments, groups, me] = await Promise.all([
      server.prisma.studentCourse.count({ where: { courseId, student: REAL_STUDENT } }),
      server.prisma.studentCourse.count({ where: { courseId, status: 'ACTIVE', student: REAL_STUDENT } }),
      server.prisma.lesson.count({ where: { courseId } }),
      server.prisma.lesson.count({ where: { courseId, isPublished: true } }),
      server.prisma.quiz.count({ where: { courseId } }),
      server.prisma.assignment.count({ where: { courseId } }),
      server.prisma.group.count({ where: { courseId, isDefault: false } }),
      server.prisma.user.findUnique({ where: { id: request.user.id }, select: { role: true } }),
    ]);
    const role = me?.role || 'EDITOR';
    return reply.send({
      success: true,
      data: {
        course: { ...course, teachers: course.teachers.map((t) => t.teacher) },
        counts: { students, activeStudents, lessons, publishedLessons: published, quizzes, assignments, groups },
        viewer: { role, canWrite: role === 'ADMIN' || role === 'SUPER_ADMIN', canViewAs: role === 'ADMIN' || role === 'SUPER_ADMIN', isSuperAdmin: role === 'SUPER_ADMIN' },
      },
    });
  });

  // GET /:courseId/students — enrolled students with group, progress, time, last visit, last grade/quiz
  server.get('/:courseId/students', async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    const course = await courseOr404(courseId, reply);
    if (!course) return;
    const enrollments = await server.prisma.studentCourse.findMany({
      where: { courseId, student: REAL_STUDENT },
      select: {
        status: true, startDate: true, groupId: true,
        group: { select: { id: true, name: true, isDefault: true, courseId: true } },
        student: { select: { id: true, name: true, email: true, photo: true, isActive: true } },
      },
      orderBy: { student: { name: 'asc' } },
    });
    const ids = enrollments.map((e) => e.student.id);
    const [progress, activity, grades, attempts] = await Promise.all([
      courseProgressMap(server.prisma, courseId, ids),
      activitySummaryFor(server.prisma, ids),
      ids.length
        ? server.prisma.grade.findMany({
            where: { courseId, studentId: { in: ids } },
            orderBy: { createdAt: 'desc' },
            select: { studentId: true, value: true, maxValue: true, type: true, createdAt: true },
          })
        : [],
      ids.length
        ? server.prisma.quizAttempt.findMany({
            where: { studentId: { in: ids }, quiz: { courseId }, status: { in: [...DONE_ATTEMPT] } },
            orderBy: { completedAt: 'desc' },
            select: { studentId: true, score: true, completedAt: true, quiz: { select: { id: true, title: true, kind: true } } },
          })
        : [],
    ]);
    const lastGrade = new Map<string, (typeof grades)[number]>();
    for (const g of grades) if (!lastGrade.has(g.studentId)) lastGrade.set(g.studentId, g);
    const lastQuiz = new Map<string, (typeof attempts)[number]>();
    for (const a of attempts) if (!lastQuiz.has(a.studentId)) lastQuiz.set(a.studentId, a);

    return reply.send({
      success: true,
      data: enrollments.map((e) => {
        const real = e.group && e.group.courseId === courseId && !e.group.isDefault ? e.group : null;
        const p = progress.get(e.student.id);
        const a = activity.get(e.student.id);
        const g = lastGrade.get(e.student.id);
        const q = lastQuiz.get(e.student.id);
        return {
          student: e.student,
          status: e.status,
          group: real ? { id: real.id, name: real.name } : null,
          groupId: real?.id ?? null, // null = not in a group (sees no lessons until assigned)
          noGroup: !real,
          progress: p?.percentage ?? 0,
          completedLessons: p?.completed ?? 0,
          openLessons: p?.open ?? 0,
          activity: a ? { last7: a.last7, lastSeenAt: a.lastSeenAt } : null,
          lastGrade: g ? { value: g.value, maxValue: g.maxValue, type: g.type, at: g.createdAt } : null,
          lastQuiz: q ? { quizId: q.quiz.id, title: q.quiz.title, kind: q.quiz.kind, score: q.score, at: q.completedAt } : null,
        };
      }),
    });
  });

  // GET /:courseId/quizzes — lesson quizzes, trainers, exams with attempt count and average score
  server.get('/:courseId/quizzes', async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    const course = await courseOr404(courseId, reply);
    if (!course) return;
    const [quizzes, stats, numbers] = await Promise.all([
      server.prisma.quiz.findMany({
        where: { courseId },
        orderBy: [{ kind: 'asc' }, { createdAt: 'asc' }],
        select: {
          id: true, title: true, kind: true, category: true, isPublished: true, isActive: true, lessonId: true,
          lesson: { select: { id: true, titleAz: true, titleRu: true, titleEn: true, order: true } },
          _count: { select: { questions: true } },
        },
      }),
      server.prisma.quizAttempt.groupBy({
        by: ['quizId'],
        where: { quiz: { courseId }, status: { in: [...DONE_ATTEMPT] }, student: REAL_STUDENT },
        _count: { _all: true },
        _avg: { score: true },
      }),
      lessonNumbers(server.prisma, courseId),
    ]);
    const students = await server.prisma.quizAttempt.groupBy({
      by: ['quizId', 'studentId'],
      where: { quiz: { courseId }, status: { in: [...DONE_ATTEMPT] }, student: REAL_STUDENT },
    });
    const studentCount = new Map<string, number>();
    for (const s of students) studentCount.set(s.quizId, (studentCount.get(s.quizId) || 0) + 1);
    const byQuiz = new Map(stats.map((s) => [s.quizId, s]));
    return reply.send({
      success: true,
      data: quizzes
        .map((q) => ({
          ...q,
          lessonNumber: q.lessonId ? numbers.get(q.lessonId) || String(q.lesson?.order ?? '') : null,
          questions: q._count.questions,
          attempts: byQuiz.get(q.id)?._count._all || 0,
          students: studentCount.get(q.id) || 0,
          avgScore: byQuiz.get(q.id)?._avg.score ?? null,
        }))
        .sort((a, b) => (a.lesson?.order ?? 1e9) - (b.lesson?.order ?? 1e9)),
    });
  });

  // GET /:courseId/assignments — assignments with submitted / unchecked / graded counts
  server.get('/:courseId/assignments', async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    const course = await courseOr404(courseId, reply);
    if (!course) return;
    const [assignments, counts] = await Promise.all([
      server.prisma.assignment.findMany({
        where: { courseId },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true, title: true, dueDate: true, maxScore: true, isActive: true, lessonId: true, isOptional: true,
          lesson: { select: { id: true, titleAz: true, titleRu: true, titleEn: true, order: true } },
        },
      }),
      server.prisma.assignmentSubmission.groupBy({
        by: ['assignmentId', 'status'],
        where: { assignment: { courseId }, student: REAL_STUDENT },
        _count: { _all: true },
      }),
    ]);
    const c = (id: string, statuses: string[]) =>
      counts.filter((x) => x.assignmentId === id && statuses.includes(x.status)).reduce((s, x) => s + x._count._all, 0);
    return reply.send({
      success: true,
      data: assignments.map((a) => ({
        ...a,
        submitted: c(a.id, ['SUBMITTED', 'LATE', 'GRADED', 'RETURNED']),
        unchecked: c(a.id, ['SUBMITTED', 'LATE']),
        graded: c(a.id, ['GRADED']),
        returned: c(a.id, ['RETURNED']),
      })),
    });
  });

  // GET /:courseId/activity?days=14&groupId= — time of the course's students by day + top lessons
  server.get('/:courseId/activity', async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    const q = request.query as { days?: string; groupId?: string };
    const course = await courseOr404(courseId, reply);
    if (!course) return;
    const days = Math.min(90, Math.max(1, parseInt(q.days || '14', 10) || 14));

    const enrollments = await server.prisma.studentCourse.findMany({
      where: { courseId, student: REAL_STUDENT },
      select: { studentId: true, groupId: true, group: { select: { courseId: true, isDefault: true } } },
    });
    // groupId=none → students without a group
    const groupFilter = q.groupId && q.groupId !== 'all' ? q.groupId : null;
    const ids = enrollments
      .filter((e) => {
        if (!groupFilter) return true;
        const gid = effectiveGroupId(courseId, e.groupId, e.group?.courseId ?? null, e.group?.isDefault);
        return groupFilter === 'none' ? gid === null : gid === groupFilter;
      })
      .map((e) => e.studentId);

    const since = bakuDayOffset(days - 1);
    const rows = ids.length
      ? await server.prisma.studentActivity.findMany({
          where: { studentId: { in: ids }, date: { gte: since } },
          select: { studentId: true, date: true, courses: true },
        })
      : [];
    const byDay = new Map<string, { active: number; passive: number; students: Set<string> }>();
    for (let i = days - 1; i >= 0; i--) byDay.set(bakuDayOffset(i).toISOString().slice(0, 10), { active: 0, passive: 0, students: new Set() });
    for (const r of rows) {
      const v = asApMap(r.courses)[courseId];
      if (!v || v.a + v.p === 0) continue;
      const d = byDay.get(r.date.toISOString().slice(0, 10));
      if (!d) continue;
      d.active += v.a;
      d.passive += v.p;
      d.students.add(r.studentId);
    }

    const sinceTs = new Date(since.getTime());
    const views = ids.length
      ? await server.prisma.activityEvent.groupBy({
          by: ['lessonId'],
          where: {
            userType: 'student', userId: { in: ids }, courseId, lessonId: { not: null },
            type: { in: ['lesson_view', 'page_view'] }, createdAt: { gte: sinceTs },
          },
          _count: { _all: true },
        })
      : [];
    const top = views.sort((a, b) => b._count._all - a._count._all).slice(0, 10);
    const lessonIds = top.map((v) => v.lessonId!).filter(Boolean);
    const [lessons, numbers] = await Promise.all([
      lessonIds.length
        ? server.prisma.lesson.findMany({ where: { id: { in: lessonIds } }, select: { id: true, titleAz: true, titleRu: true, titleEn: true, order: true } })
        : [],
      lessonNumbers(server.prisma, courseId),
    ]);
    const lessonMap = new Map(lessons.map((l) => [l.id, l]));

    const daily = [...byDay.entries()].map(([date, d]) => ({ date, active: d.active, passive: d.passive, total: d.active + d.passive, students: d.students.size }));
    return reply.send({
      success: true,
      data: {
        days,
        students: ids.length,
        totals: daily.reduce((s, d) => ({ active: s.active + d.active, passive: s.passive + d.passive, total: s.total + d.total }), { active: 0, passive: 0, total: 0 }),
        daily,
        topLessons: top.map((v) => ({
          lessonId: v.lessonId, views: v._count._all,
          number: numbers.get(v.lessonId!) || null,
          lesson: lessonMap.get(v.lessonId!) || null,
        })),
      },
    });
  });
}
