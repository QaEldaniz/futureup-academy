import { FastifyInstance, FastifyRequest } from 'fastify';
import { activitySummaryFor } from '../utils/activity.js';
import { adminAuth } from '../middleware/auth.middleware.js';
import bcrypt from 'bcrypt';
import { stripSecretsFromResponses } from '../utils/sanitize.js';
import { revokeUserSessions } from '../utils/sessions.js';
import { removeUserDevices } from '../utils/devices.js';

/** Student.isTest may only be changed by a SUPER_ADMIN (role re-read from the database). */
async function isSuperAdmin(server: FastifyInstance, request: FastifyRequest) {
  const u = await server.prisma.user.findUnique({ where: { id: request.user.id }, select: { role: true, isActive: true } });
  return !!u && u.isActive && u.role === 'SUPER_ADMIN';
}

export async function studentRoutes(server: FastifyInstance) {
  // Never return password hashes / lockout state to the admin UI
  stripSecretsFromResponses(server);

  // GET /list - Simple list for dropdowns (admin auth)
  server.get('/list', { preHandler: [adminAuth] }, async (request, reply) => {
    // Test accounts are not offered in dropdowns (certificates, reviews, ...)
    const students = await server.prisma.student.findMany({
      where: { isTest: false },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    return reply.send({ success: true, data: students });
  });

  // GET / - List students with pagination/search (admin auth)
  server.get('/', { preHandler: [adminAuth] }, async (request, reply) => {
    const {
      page = '1',
      limit = '10',
      search,
      groupId,
    } = request.query as {
      page?: string;
      limit?: string;
      search?: string;
      groupId?: string;
    };

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(50, Math.max(1, parseInt(limit, 10) || 10));
    const skip = (pageNum - 1) * limitNum;

    const where: any = {};

    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
        { phone: { contains: search, mode: 'insensitive' } },
      ];
    }

    // Group membership is per enrollment (StudentCourse.groupId)
    if (groupId) {
      where.courses = { some: { groupId } };
    }

    const [data, total] = await Promise.all([
      server.prisma.student.findMany({
        where,
        include: {
          courses: {
            include: {
              course: {
                select: {
                  id: true,
                  slug: true,
                  titleAz: true,
                  titleRu: true,
                  titleEn: true,
                },
              },
            },
          },
          group: true,
          _count: {
            select: {
              certificates: true,
              reviewsReceived: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limitNum,
      }),
      server.prisma.student.count({ where }),
    ]);

    // Time on site (last 7 days, active / total) and last visit
    const activity = await activitySummaryFor(server.prisma, data.map((s) => s.id));

    return reply.send({
      success: true,
      data: data.map((s) => ({ ...s, activity: activity.get(s.id) || null })),
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum),
    });
  });

  // GET /:id - Get student details (admin auth)
  server.get('/:id', { preHandler: [adminAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };

    const student = await server.prisma.student.findUnique({
      where: { id },
      include: {
        courses: {
          include: {
            course: {
              select: {
                id: true,
                slug: true,
                titleAz: true,
                titleRu: true,
                titleEn: true,
                image: true,
              },
            },
            group: { select: { id: true, name: true, isDefault: true, courseId: true } },
          },
        },
        certificates: {
          include: {
            course: {
              select: { id: true, titleAz: true, titleRu: true, titleEn: true },
            },
            teacher: {
              select: { id: true, nameAz: true, nameRu: true, nameEn: true },
            },
          },
        },
        reviewsReceived: {
          include: {
            teacherAuthor: {
              select: { id: true, nameAz: true, nameRu: true, nameEn: true },
            },
          },
          orderBy: { createdAt: 'desc' },
        },
        group: true,
      },
    });

    if (!student) {
      return reply.status(404).send({ success: false, message: 'Student not found' });
    }

    return reply.send({ success: true, data: student });
  });

  // POST / - Create student (admin auth)
  server.post('/', { preHandler: [adminAuth] }, async (request, reply) => {
    const body = request.body as {
      name: string;
      email: string;
      phone?: string;
      photo?: string;
      groupId?: string;
      courseIds?: string[];
      password?: string;
      mustChangePassword?: boolean;
      isTest?: boolean;
    };

    const { courseIds, password, mustChangePassword, isTest, ...studentData } = body;
    const testFlag = isTest !== undefined && (await isSuperAdmin(server, request)) ? { isTest: !!isTest } : {};

    const student = await server.prisma.student.create({
      data: {
        ...studentData,
        ...testFlag,
        // The school entered this address itself — no e-mail verification step
        emailVerified: true,
        // A password set by the admin is temporary: changed on first login unless the admin unticks it
        ...(password
          ? { password: await bcrypt.hash(password, 10), mustChangePassword: mustChangePassword !== false }
          : {}),
        courses: courseIds?.length
          ? {
              create: courseIds.map((courseId) => ({ courseId })),
            }
          : undefined,
      },
      include: {
        courses: {
          include: {
            course: true,
          },
        },
        group: true,
      },
    });

    return reply.status(201).send({ success: true, data: student });
  });

  // PUT /:id - Update student (admin auth)
  server.put('/:id', { preHandler: [adminAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as {
      name?: string;
      email?: string;
      phone?: string;
      photo?: string;
      isActive?: boolean;
      groupId?: string;
      courseIds?: string[];
      password?: string;
      mustChangePassword?: boolean;
      isTest?: boolean;
    };

    const existing = await server.prisma.student.findUnique({ where: { id } });
    if (!existing) {
      return reply.status(404).send({ success: false, message: 'Student not found' });
    }

    const { courseIds, password, mustChangePassword, isTest, ...studentData } = body;
    // Test account flag: SUPER_ADMIN only, silently ignored for other roles
    if (isTest !== undefined && (await isSuperAdmin(server, request))) (studentData as any).isTest = !!isTest;
    if (password) {
      (studentData as any).password = await bcrypt.hash(password, 10);
      // A password set by the admin is temporary by default
      (studentData as any).mustChangePassword = mustChangePassword !== false;
    } else if (mustChangePassword !== undefined && existing.password) {
      (studentData as any).mustChangePassword = !!mustChangePassword;
    }

    // If courseIds are provided, sync course enrollments: remove the missing ones, add the new ones.
    // Kept enrollments are not recreated, so their group (StudentCourse.groupId), status and dates survive.
    if (courseIds !== undefined) {
      const wanted = [...new Set(courseIds)];
      await server.prisma.studentCourse.deleteMany({ where: { studentId: id, courseId: { notIn: wanted } } });
      if (wanted.length > 0) {
        await server.prisma.studentCourse.createMany({
          data: wanted.map((courseId) => ({ studentId: id, courseId })),
          skipDuplicates: true,
        });
      }
    }

    const student = await server.prisma.student.update({
      where: { id },
      data: studentData,
      include: {
        courses: {
          include: {
            course: true,
          },
        },
        group: true,
      },
    });

    // Deactivation or a password set by the admin ends every session of the student (web and app)
    if ((body.isActive === false && existing.isActive) || password) {
      await revokeUserSessions(server.prisma, id, 'student');
    }
    // A deactivated student gets no more pushes
    if (body.isActive === false && existing.isActive) await removeUserDevices(server.prisma, id, 'student');

    return reply.send({ success: true, data: student });
  });

  // DELETE /:id - Delete student (admin auth)
  server.delete('/:id', { preHandler: [adminAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };

    const existing = await server.prisma.student.findUnique({ where: { id } });
    if (!existing) {
      return reply.status(404).send({ success: false, message: 'Student not found' });
    }

    await server.prisma.student.delete({ where: { id } });
    // No FK from device_tokens / refresh_tokens to students: remove the push devices and sessions explicitly
    await removeUserDevices(server.prisma, id, 'student');
    await revokeUserSessions(server.prisma, id, 'student');

    return reply.send({ success: true, message: 'Student deleted successfully' });
  });
}
