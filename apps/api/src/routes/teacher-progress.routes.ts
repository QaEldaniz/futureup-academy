import { FastifyInstance } from 'fastify';
import { Prisma } from '@prisma/client';
import { adminOrTeacherAuth } from '../middleware/auth.middleware.js';
import { isCourseStaff } from '../utils/live-access.js';
import { REAL_STUDENT } from '../utils/lesson-access.js';
import { parsePeriod } from '../utils/ceo-activity.js';
import { buildProgressDetail, buildProgressReport } from '../utils/student-progress.js';
import { hidesSelfPaced, staffEnrollmentWhere, type Viewer } from '../utils/self-paced.js';

/**
 * Teacher «Student progress» of one course. Registered under /api/teacher.
 * Access: a teacher of the course (TeacherCourse) or an admin (as every teacher-course route).
 * Same report as the CEO page (utils/student-progress.ts), limited to the course; exposes only what the
 * teacher's student pages already show (name, e-mail, photo) — no phones, payments or AI conversation texts.
 * Students of self-paced groups (Group.selfPaced) are not shown to teachers (admins see them).
 */
export async function teacherProgressRoutes(server: FastifyInstance) {
  const prisma = server.prisma;
  const str = (v: unknown, max = 64) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : undefined);

  async function enrollments(courseId: string, q: Record<string, string | undefined>, viewer: Viewer) {
    const where: Prisma.StudentCourseWhereInput = { courseId, student: REAL_STUDENT, ...staffEnrollmentWhere(viewer) };
    if (str(q.studentId)) where.studentId = q.studentId;
    // groupId=none → enrollments without a group
    if (q.groupId === 'none') where.groupId = null;
    else if (str(q.groupId)) where.groupId = q.groupId;
    if (q.status === 'ACTIVE' || q.status === 'COMPLETED' || q.status === 'DROPPED') where.status = q.status;
    else if (q.status !== 'all') where.status = 'ACTIVE';
    return prisma.studentCourse.findMany({
      where,
      select: {
        studentId: true, courseId: true, status: true, groupId: true,
        student: { select: { id: true, name: true, email: true, photo: true } },
        course: { select: { id: true, titleAz: true, titleRu: true, titleEn: true } },
        group: { select: { id: true, name: true, isDefault: true, courseId: true } },
      },
      orderBy: [{ student: { name: 'asc' } }],
    });
  }

  // GET /courses/:courseId/progress?period=7d|30d|90d|all|custom&from=&to=&groupId=&status=&sort=
  server.get('/courses/:courseId/progress', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    if (!(await isCourseStaff(server, request.user, courseId))) {
      return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
    }
    const course = await prisma.course.findUnique({
      where: { id: courseId },
      select: {
        id: true, titleAz: true, titleRu: true, titleEn: true,
        groups: {
          where: { isDefault: false, ...(hidesSelfPaced(request.user) ? { selfPaced: false } : {}) },
          select: { id: true, name: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!course) return reply.status(404).send({ success: false, message: 'Course not found' });
    const q = request.query as Record<string, string | undefined>;
    const now = new Date();
    const range = parsePeriod(q, now);
    const rows = await enrollments(courseId, { groupId: q.groupId, status: q.status }, request.user);
    const report = await buildProgressReport(prisma, rows, range, { now, sort: q.sort });
    const { groups, ...courseView } = course;
    return reply.send({ success: true, data: { range, course: courseView, groups, ...report } });
  });

  // GET /courses/:courseId/progress/:studentId?period=&from=&to= — daily series + available quizzes / assignments
  server.get('/courses/:courseId/progress/:studentId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { courseId, studentId } = request.params as { courseId: string; studentId: string };
    if (!(await isCourseStaff(server, request.user, courseId))) {
      return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
    }
    const rows = await enrollments(courseId, { studentId, status: 'all' }, request.user);
    if (!rows.length) return reply.status(404).send({ success: false, message: 'Student is not enrolled in this course' });
    const q = request.query as Record<string, string | undefined>;
    const now = new Date();
    const detail = await buildProgressDetail(prisma, studentId, rows, parsePeriod(q, now), now);
    return reply.send({ success: true, data: { ...detail, student: rows[0].student } });
  });
}
