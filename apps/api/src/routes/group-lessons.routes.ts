import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { adminOrTeacherAuth } from '../middleware/auth.middleware.js';
import { auditLog } from '../utils/audit.js';
import { logServerEvent } from '../utils/events.js';
import { notifyLessonsOpened } from '../utils/course-events.js';
import { openGroupLessons, parseDueInput } from '../utils/deadlines.js';
import {
  syncGroupLessons, lessonNumbers, isTrainer, courseProgressMap, REAL_STUDENT,
} from '../utils/lesson-access.js';

/**
 * Teacher LMS: per-group lesson order and access ("Уроки группы").
 * Registered under /api/teacher. Teachers manage only their courses (TeacherCourse), admins all.
 * Only real groups of the course: there is no "default" group (students without a group see no lessons).
 * Self-paced groups (Group.selfPaced): teachers see them read-only (lesson order, flag) — no students, no
 * changes (403 SELF_PACED); admins manage them as any group (opening a lesson there opens it for all its
 * students, without deadlines; the per-student progression is utils/self-paced.ts).
 */

async function hasCourseAccess(server: FastifyInstance, user: { id: string; type: string }, courseId: string) {
  if (user.type === 'admin') return true;
  if (user.type !== 'teacher') return false;
  const tc = await server.prisma.teacherCourse.findUnique({
    where: { teacherId_courseId: { teacherId: user.id, courseId } },
  });
  return !!tc;
}

const MAX_IDS = 1000;
const idList = (v: unknown): string[] | null =>
  Array.isArray(v) && v.length <= MAX_IDS && v.every((x) => typeof x === 'string' && x.length > 0 && x.length < 64)
    ? [...new Set(v as string[])]
    : null;

export async function groupLessonRoutes(server: FastifyInstance) {
  /** Checks course access and resolves the group (404 when it is not a group of the course). */
  async function resolve(request: FastifyRequest, reply: FastifyReply) {
    const { courseId, groupId: rawGroupId } = request.params as { courseId: string; groupId?: string };
    if (!(await hasCourseAccess(server, request.user, courseId))) {
      reply.status(403).send({ success: false, message: 'Access denied' });
      return null;
    }
    const course = await server.prisma.course.findUnique({ where: { id: courseId }, select: { id: true } });
    if (!course) {
      reply.status(404).send({ success: false, message: 'Course not found' });
      return null;
    }
    if (rawGroupId === undefined) return { courseId, groupId: '', selfPaced: false };
    // Legacy default groups (isDefault) are never addressable: lessons opened there reached nobody.
    const g = await server.prisma.group.findFirst({ where: { id: rawGroupId, courseId, isDefault: false }, select: { id: true, selfPaced: true } });
    if (!g) {
      reply.status(404).send({ success: false, message: 'Group not found in this course' });
      return null;
    }
    return { courseId, groupId: g.id, selfPaced: g.selfPaced };
  }

  /** resolve() + the self-paced rule: teachers can't change a self-paced group or see its students. */
  async function resolveWritable(request: FastifyRequest, reply: FastifyReply) {
    const r = await resolve(request, reply);
    if (!r) return null;
    if (r.selfPaced && request.user.type !== 'admin') {
      reply.status(403).send({ success: false, code: 'SELF_PACED', message: 'Self-paced groups are managed by the school administration' });
      return null;
    }
    return r;
  }

  function journal(request: FastifyRequest, courseId: string, groupId: string, action: string, meta: Record<string, unknown>) {
    const u = request.user;
    auditLog(server.prisma, request, {
      event: `GROUP_LESSONS_${action.toUpperCase()}`,
      userId: u.id,
      userType: u.type,
      metadata: { courseId, groupId, ...meta },
    });
    logServerEvent(server.prisma, request, { type: 'group_lessons', courseId, meta: { action, groupId, ...meta } });
  }

  /** Full state of a group: lessons in group order + exams. */
  async function groupState(courseId: string, groupId: string) {
    const [rows, lessons, numbers, quizzes, quizAccess, group] = await Promise.all([
      syncGroupLessons(server.prisma, groupId, courseId),
      server.prisma.lesson.findMany({
        where: { courseId },
        select: {
          id: true, titleAz: true, titleRu: true, titleEn: true, order: true, isPublished: true,
          _count: { select: { materials: true, assignments: true, quizzes: true } },
        },
      }),
      lessonNumbers(server.prisma, courseId),
      server.prisma.quiz.findMany({
        where: { courseId, lessonId: null, OR: [{ kind: 'EXAM' }, { kind: 'PRACTICE', category: 'materials' }] },
        orderBy: [{ kind: 'asc' }, { title: 'asc' }],
        select: { id: true, title: true, kind: true, category: true, isPublished: true, isActive: true, _count: { select: { questions: true } } },
      }),
      server.prisma.groupQuizAccess.findMany({ where: { groupId } }),
      server.prisma.group.findUnique({
        where: { id: groupId },
        select: { id: true, name: true, isDefault: true, startDate: true, endDate: true, selfPaced: true },
      }),
    ]);
    const byId = new Map(lessons.map((l) => [l.id, l]));
    const qa = new Map(quizAccess.map((q) => [q.quizId, q]));
    const openIds = new Set(rows.filter((r) => r.openedAt).map((r) => r.lessonId));

    // Module trainer: how many questions are available for the group right now
    const trainerIds = quizzes.filter((q) => isTrainer(q)).map((q) => q.id);
    const trainerQs = trainerIds.length
      ? await server.prisma.quizQuestion.findMany({ where: { quizId: { in: trainerIds } }, select: { quizId: true, sourceLessonId: true } })
      : [];

    return {
      group,
      lessons: rows.map((r, i) => {
        const l = byId.get(r.lessonId)!;
        return {
          lessonId: r.lessonId,
          index: i + 1,
          position: r.position,
          number: numbers.get(r.lessonId) || String(l.order),
          courseOrder: l.order,
          titleAz: l.titleAz, titleRu: l.titleRu, titleEn: l.titleEn,
          isPublished: l.isPublished,
          openedAt: r.openedAt,
          openedById: r.openedById,
          dueAt: r.dueAt,
          counts: l._count,
        };
      }),
      exams: quizzes.filter((q) => q.kind === 'EXAM').map((q) => ({
        quizId: q.id, title: q.title, isPublished: q.isPublished && q.isActive, questions: q._count.questions,
        openedAt: qa.get(q.id)?.openedAt ?? null,
      })),
      trainers: quizzes.filter((q) => isTrainer(q)).map((q) => {
        const qs = trainerQs.filter((t) => t.quizId === q.id);
        return {
          quizId: q.id, title: q.title, isPublished: q.isPublished && q.isActive, questions: qs.length,
          availableQuestions: qs.filter((t) => !t.sourceLessonId || openIds.has(t.sourceLessonId)).length,
        };
      }),
      openCount: openIds.size,
      total: rows.length,
    };
  }

  // GET /courses/:courseId/lesson-groups — real groups of the course (never the legacy default group)
  server.get('/courses/:courseId/lesson-groups', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const r = await resolve(request, reply);
    if (!r) return;
    const groups = await server.prisma.group.findMany({
      where: { courseId: r.courseId, isDefault: false },
      orderBy: { createdAt: 'asc' },
      select: { id: true, name: true, isDefault: true, startDate: true, endDate: true, selfPaced: true },
    });
    // Membership is per enrollment (StudentCourse.groupId); students without a group of the course are not counted
    const enrolled = await server.prisma.studentCourse.findMany({
      where: { courseId: r.courseId, status: 'ACTIVE', student: REAL_STUDENT, groupId: { in: groups.map((g) => g.id) } },
      select: { groupId: true },
    });
    const counts = new Map<string, number>();
    for (const e of enrolled) counts.set(e.groupId!, (counts.get(e.groupId!) || 0) + 1);
    return reply.send({
      success: true,
      // a self-paced group is listed for teachers with its flag only (its students are not theirs)
      data: groups.map((g) => ({ ...g, studentCount: g.selfPaced && request.user.type !== 'admin' ? null : counts.get(g.id) || 0 })),
    });
  });

  // GET /courses/:courseId/lesson-groups/:groupId — lessons in group order with status + exams
  server.get('/courses/:courseId/lesson-groups/:groupId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const r = await resolve(request, reply);
    if (!r) return;
    return reply.send({ success: true, data: await groupState(r.courseId, r.groupId) });
  });

  // GET /courses/:courseId/lesson-groups/:groupId/students — read-only list of the group's students
  // (teachers see groups of their courses; groups are created/edited only in the admin panel)
  server.get('/courses/:courseId/lesson-groups/:groupId/students', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const r = await resolveWritable(request, reply);
    if (!r) return;
    const rows = await server.prisma.studentCourse.findMany({
      where: { courseId: r.courseId, groupId: r.groupId, student: REAL_STUDENT },
      select: { status: true, student: { select: { id: true, name: true, email: true, photo: true } } },
      orderBy: { student: { name: 'asc' } },
    });
    const progress = await courseProgressMap(server.prisma, r.courseId, rows.map((x) => x.student.id));
    return reply.send({
      success: true,
      data: rows.map((x) => ({ ...x.student, status: x.status, progress: progress.get(x.student.id)?.percentage ?? 0 })),
    });
  });

  // PUT /courses/:courseId/lesson-groups/:groupId/order — { lessonIds: [...] } new order
  // (lessons of the course missing from the list keep their relative order after the listed ones)
  server.put('/courses/:courseId/lesson-groups/:groupId/order', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const r = await resolveWritable(request, reply);
    if (!r) return;
    const ids = idList((request.body as { lessonIds?: unknown })?.lessonIds);
    if (!ids || ids.length === 0) return reply.status(400).send({ success: false, message: 'lessonIds must be a non-empty array' });
    const rows = await syncGroupLessons(server.prisma, r.groupId, r.courseId);
    const known = new Set(rows.map((x) => x.lessonId));
    const unknown = ids.filter((id) => !known.has(id));
    if (unknown.length) return reply.status(400).send({ success: false, message: 'Some lessons do not belong to this course', data: { unknown } });
    const listed = new Set(ids);
    const finalOrder = [...ids, ...rows.map((x) => x.lessonId).filter((id) => !listed.has(id))];
    await server.prisma.$transaction(finalOrder.map((lessonId, i) =>
      server.prisma.groupLesson.update({ where: { groupId_lessonId: { groupId: r.groupId, lessonId } }, data: { position: i + 1 } })));
    journal(request, r.courseId, r.groupId, 'reorder', { count: finalOrder.length });
    return reply.send({ success: true, data: await groupState(r.courseId, r.groupId) });
  });

  // POST /courses/:courseId/lesson-groups/:groupId/order/reset — back to the course order (Lesson.order)
  server.post('/courses/:courseId/lesson-groups/:groupId/order/reset', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const r = await resolveWritable(request, reply);
    if (!r) return;
    await syncGroupLessons(server.prisma, r.groupId, r.courseId);
    const lessons = await server.prisma.lesson.findMany({
      where: { courseId: r.courseId }, orderBy: [{ order: 'asc' }, { createdAt: 'asc' }], select: { id: true },
    });
    await server.prisma.$transaction(lessons.map((l, i) =>
      server.prisma.groupLesson.update({ where: { groupId_lessonId: { groupId: r.groupId, lessonId: l.id } }, data: { position: i + 1 } })));
    journal(request, r.courseId, r.groupId, 'reset_order', { count: lessons.length });
    return reply.send({ success: true, data: await groupState(r.courseId, r.groupId) });
  });

  // POST /courses/:courseId/lesson-groups/:groupId/open
  //   { lessonIds: [...] }       — open these lessons
  //   { next: true }             — open the first closed lesson in group order
  //   { upToLessonId: "..." }    — open every lesson up to and including this one (group order)
  server.post('/courses/:courseId/lesson-groups/:groupId/open', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const r = await resolveWritable(request, reply);
    if (!r) return;
    const body = (request.body || {}) as { lessonIds?: unknown; next?: boolean; upToLessonId?: string };
    const rows = await syncGroupLessons(server.prisma, r.groupId, r.courseId);
    let target: string[];
    let mode: string;
    if (body.next) {
      mode = 'next';
      const first = rows.find((x) => !x.openedAt);
      target = first ? [first.lessonId] : [];
    } else if (typeof body.upToLessonId === 'string') {
      mode = 'up_to';
      const idx = rows.findIndex((x) => x.lessonId === body.upToLessonId);
      if (idx < 0) return reply.status(400).send({ success: false, message: 'Lesson not found in this course' });
      target = rows.slice(0, idx + 1).filter((x) => !x.openedAt).map((x) => x.lessonId);
    } else {
      mode = 'lessons';
      const ids = idList(body.lessonIds);
      if (!ids || !ids.length) return reply.status(400).send({ success: false, message: 'lessonIds, next or upToLessonId is required' });
      const known = new Set(rows.map((x) => x.lessonId));
      if (ids.some((id) => !known.has(id))) return reply.status(400).send({ success: false, message: 'Some lessons do not belong to this course' });
      const closed = new Set(rows.filter((x) => !x.openedAt).map((x) => x.lessonId));
      target = ids.filter((id) => closed.has(id));
    }
    if (target.length) {
      // openedAt + a default deadline (end of the Baku day, 7 days later) unless one is already set
      await openGroupLessons(server.prisma, r.groupId, target, request.user.id);
      journal(request, r.courseId, r.groupId, 'open', { mode, lessonIds: target });
      // Tell the group's students (bell + push). Never fails the teacher's action.
      try {
        await notifyLessonsOpened(server.prisma, r.courseId, r.groupId, target);
      } catch (err) {
        request.log.warn({ err }, 'lesson-opened notification failed');
      }
    }
    return reply.send({ success: true, data: { changed: target, ...(await groupState(r.courseId, r.groupId)) } });
  });

  // PUT /courses/:courseId/lesson-groups/:groupId/lessons/:lessonId/due — { dueAt: "YYYY-MM-DD" | ISO | null }
  // Deadline of the lesson's assignments for this group (null = no deadline). An assignment's own dueDate wins.
  server.put('/courses/:courseId/lesson-groups/:groupId/lessons/:lessonId/due', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const r = await resolveWritable(request, reply);
    if (!r) return;
    const { lessonId } = request.params as { lessonId: string };
    const dueAt = parseDueInput((request.body as { dueAt?: unknown } | undefined)?.dueAt);
    if (dueAt === undefined) return reply.status(400).send({ success: false, message: 'dueAt must be a date (YYYY-MM-DD), an ISO date-time or null' });
    const rows = await syncGroupLessons(server.prisma, r.groupId, r.courseId);
    if (!rows.some((x) => x.lessonId === lessonId)) return reply.status(404).send({ success: false, message: 'Lesson not found in this course' });
    await server.prisma.groupLesson.update({ where: { groupId_lessonId: { groupId: r.groupId, lessonId } }, data: { dueAt } });
    journal(request, r.courseId, r.groupId, 'due', { lessonId, dueAt: dueAt?.toISOString() ?? null });
    return reply.send({ success: true, data: await groupState(r.courseId, r.groupId) });
  });

  // POST /courses/:courseId/lesson-groups/:groupId/close — { lessonIds: [...] } or { all: true }
  // (the lesson's deadline is kept: closing is often temporary, and reopening refreshes a past deadline)
  server.post('/courses/:courseId/lesson-groups/:groupId/close', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const r = await resolveWritable(request, reply);
    if (!r) return;
    const body = (request.body || {}) as { lessonIds?: unknown; all?: boolean };
    const rows = await syncGroupLessons(server.prisma, r.groupId, r.courseId);
    const open = rows.filter((x) => x.openedAt).map((x) => x.lessonId);
    let target: string[];
    if (body.all) target = open;
    else {
      const ids = idList(body.lessonIds);
      if (!ids || !ids.length) return reply.status(400).send({ success: false, message: 'lessonIds or all is required' });
      const known = new Set(rows.map((x) => x.lessonId));
      if (ids.some((id) => !known.has(id))) return reply.status(400).send({ success: false, message: 'Some lessons do not belong to this course' });
      const openSet = new Set(open);
      target = ids.filter((id) => openSet.has(id));
    }
    if (target.length) {
      await server.prisma.groupLesson.updateMany({
        where: { groupId: r.groupId, lessonId: { in: target } },
        data: { openedAt: null, openedById: request.user.id },
      });
      journal(request, r.courseId, r.groupId, 'close', { lessonIds: target });
    }
    return reply.send({ success: true, data: { changed: target, ...(await groupState(r.courseId, r.groupId)) } });
  });

  // POST /courses/:courseId/lesson-groups/:groupId/quizzes/:quizId/(open|close) — module exams (EXAM without lesson)
  for (const action of ['open', 'close'] as const) {
    server.post(`/courses/:courseId/lesson-groups/:groupId/quizzes/:quizId/${action}`, { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
      const r = await resolveWritable(request, reply);
      if (!r) return;
      const { quizId } = request.params as { quizId: string };
      const quiz = await server.prisma.quiz.findFirst({ where: { id: quizId, courseId: r.courseId }, select: { id: true, kind: true, lessonId: true, title: true } });
      if (!quiz) return reply.status(404).send({ success: false, message: 'Quiz not found in this course' });
      if (quiz.kind !== 'EXAM' || quiz.lessonId) {
        return reply.status(400).send({ success: false, message: 'Only module exams (EXAM without a lesson) are opened per group' });
      }
      const openedAt = action === 'open' ? new Date() : null;
      await server.prisma.groupQuizAccess.upsert({
        where: { groupId_quizId: { groupId: r.groupId, quizId } },
        create: { groupId: r.groupId, quizId, openedAt, openedById: request.user.id },
        update: { openedAt, openedById: request.user.id },
      });
      journal(request, r.courseId, r.groupId, `exam_${action}`, { quizId, title: quiz.title });
      return reply.send({ success: true, data: await groupState(r.courseId, r.groupId) });
    });
  }
}
