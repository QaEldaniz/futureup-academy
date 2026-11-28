import { FastifyInstance } from 'fastify';
import { anyAuth } from '../middleware/auth.middleware.js';
import { auditLog } from '../utils/audit.js';
import { logServerEvent } from '../utils/events.js';
import { teacherHasStudent } from '../utils/activity.js';
import { defaultGroupId } from '../utils/lesson-access.js';
import {
  VIEW_AS_COOKIE, VIEW_AS_COOKIE_OPTIONS, VIEW_AS_TTL_SEC, readViewAsCookie, type ViewAsClaim,
} from '../utils/view-as.js';

/**
 * "View as student" — read-only. Registered under /api/view-as.
 * These endpoints always run with the viewer's own identity (the view-as hook passes them through).
 *
 *  POST /start  { studentId } | { courseId, groupId }   → sets the futureup_viewas cookie (60 min)
 *  GET  /status                                          → who is being viewed, by whom, until when
 *  POST /stop                                            → removes the cookie
 */
export async function viewAsRoutes(server: FastifyInstance) {
  server.post('/start', {
    preHandler: [anyAuth],
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const u = request.user;
    const body = (request.body || {}) as { studentId?: unknown; courseId?: unknown; groupId?: unknown };

    // Who may view: SUPER_ADMIN / ADMIN (role re-read from the DB), teachers (own courses' students)
    let byRole: string;
    if (u.type === 'admin') {
      const admin = await server.prisma.user.findUnique({ where: { id: u.id }, select: { role: true, isActive: true } });
      if (!admin || !admin.isActive || (admin.role !== 'ADMIN' && admin.role !== 'SUPER_ADMIN')) {
        return reply.status(403).send({ success: false, code: 'VIEW_AS_DENIED', message: 'ADMIN or SUPER_ADMIN role required' });
      }
      byRole = admin.role;
    } else if (u.type === 'teacher') {
      byRole = 'teacher';
    } else {
      return reply.status(403).send({ success: false, code: 'VIEW_AS_DENIED', message: 'Admin or teacher access required' });
    }

    let studentId = typeof body.studentId === 'string' && body.studentId.length < 64 ? body.studentId : '';
    if (!studentId && typeof body.courseId === 'string' && typeof body.groupId === 'string') {
      // "View as a student of the group": any active student of the group
      const courseId = body.courseId;
      const groupId = body.groupId;
      if (u.type === 'teacher') {
        const tc = await server.prisma.teacherCourse.findUnique({ where: { teacherId_courseId: { teacherId: u.id, courseId } } });
        if (!tc) return reply.status(403).send({ success: false, code: 'VIEW_AS_DENIED', message: 'Not your course' });
      }
      const group = await server.prisma.group.findFirst({ where: { id: groupId, courseId }, select: { id: true, isDefault: true } });
      const isDef = groupId === 'default' || groupId === defaultGroupId(courseId) || !!group?.isDefault;
      if (!group && !isDef) return reply.status(404).send({ success: false, message: 'Group not found in this course' });
      const first = await server.prisma.studentCourse.findFirst({
        where: isDef
          ? { courseId, status: 'ACTIVE', OR: [{ groupId: null }, { group: { isDefault: true } }, { group: { courseId: { not: courseId } } }] }
          : { courseId, status: 'ACTIVE', groupId },
        orderBy: { student: { name: 'asc' } },
        select: { studentId: true },
      });
      if (!first) return reply.status(404).send({ success: false, code: 'GROUP_EMPTY', message: 'There are no students in this group' });
      studentId = first.studentId;
    }
    if (!studentId) return reply.status(400).send({ success: false, message: 'studentId (or courseId + groupId) is required' });

    const student = await server.prisma.student.findUnique({
      where: { id: studentId },
      select: { id: true, name: true, email: true, photo: true },
    });
    if (!student) return reply.status(404).send({ success: false, message: 'Student not found' });
    if (u.type === 'teacher' && !(await teacherHasStudent(server.prisma, u.id, studentId))) {
      return reply.status(403).send({ success: false, code: 'VIEW_AS_DENIED', message: 'Not your student' });
    }

    const viewAs: ViewAsClaim = { byId: u.id, byType: u.type as 'admin' | 'teacher', byRole };
    const token = server.jwt.sign(
      { id: student.id, role: 'student', type: 'student', viewAs, readOnly: true } as any,
      { expiresIn: VIEW_AS_TTL_SEC },
    );
    reply.setCookie(VIEW_AS_COOKIE, token, VIEW_AS_COOKIE_OPTIONS);

    const expiresAt = new Date(Date.now() + VIEW_AS_TTL_SEC * 1000);
    auditLog(server.prisma, request, {
      event: 'VIEW_AS_START',
      userId: u.id,
      userType: u.type,
      metadata: { studentId: student.id, studentEmail: student.email, byRole, expiresAt: expiresAt.toISOString() },
    });
    logServerEvent(server.prisma, request, { type: 'view_as_start', target: student.id, meta: { studentId: student.id, byRole } }, { id: u.id, type: u.type });

    return reply.send({ success: true, data: { student, expiresAt } });
  });

  // GET /status — no viewer session needed: the signed cookie itself proves the view-as grant
  server.get('/status', async (request, reply) => {
    const p = readViewAsCookie(server, request);
    if (!p) return reply.send({ success: true, data: { active: false } });
    const [student, viewer] = await Promise.all([
      server.prisma.student.findUnique({ where: { id: p.id }, select: { id: true, name: true, email: true, photo: true } }),
      p.viewAs.byType === 'admin'
        ? server.prisma.user.findUnique({ where: { id: p.viewAs.byId }, select: { id: true, name: true } })
        : server.prisma.teacher.findUnique({ where: { id: p.viewAs.byId }, select: { id: true, nameAz: true, nameRu: true, nameEn: true } }),
    ]);
    if (!student) return reply.send({ success: true, data: { active: false } });
    return reply.send({
      success: true,
      data: {
        active: true,
        readOnly: true,
        student,
        viewer: viewer ? { ...viewer, type: p.viewAs.byType, role: p.viewAs.byRole } : null,
        expiresAt: p.exp ? new Date(p.exp * 1000) : null,
      },
    });
  });

  server.post('/stop', async (request, reply) => {
    const p = readViewAsCookie(server, request);
    reply.clearCookie(VIEW_AS_COOKIE, { path: '/' });
    if (p) {
      auditLog(server.prisma, request, {
        event: 'VIEW_AS_STOP',
        userId: p.viewAs.byId,
        userType: p.viewAs.byType,
        metadata: { studentId: p.id, byRole: p.viewAs.byRole },
      });
      logServerEvent(server.prisma, request, { type: 'view_as_stop', target: p.id, meta: { studentId: p.id } }, { id: p.viewAs.byId, type: p.viewAs.byType });
    }
    return reply.send({ success: true, data: { stopped: !!p } });
  });
}
