import { FastifyInstance, FastifyRequest } from 'fastify';
import bcrypt from 'bcrypt';
import { adminAuth } from '../middleware/auth.middleware.js';
import { revokeUserSessions } from '../utils/sessions.js';

export async function teacherRoutes(server: FastifyInstance) {
  // GET /list - Simple list for dropdowns (admin auth)
  server.get('/list', { preHandler: [adminAuth] }, async (request, reply) => {
    const teachers = await server.prisma.teacher.findMany({
      select: { id: true, nameAz: true, nameRu: true, nameEn: true },
      orderBy: { nameEn: 'asc' },
    });
    const data = teachers.map((t: any) => ({ id: t.id, name: t.nameEn || t.nameAz }));
    return reply.send({ success: true, data });
  });

  // The same plugin is registered at /api/teachers (public site) and /api/admin/teachers (admin panel).
  // Public scope: only teachers shown on the site (isActive && isPublic), and never the e-mail
  // (= Teacher Portal login) or any account/service field. Admin scope: admin auth + full card.
  const adminScope = server.prefix.startsWith('/api/admin');

  const courseSelect = {
    include: {
      course: {
        select: { id: true, slug: true, titleAz: true, titleRu: true, titleEn: true, image: true },
      },
    },
  } as const;

  const publicSelect = {
    id: true,
    nameAz: true,
    nameRu: true,
    nameEn: true,
    bioAz: true,
    bioRu: true,
    bioEn: true,
    photo: true,
    specialization: true,
    linkedin: true,
    github: true,
    website: true,
    courses: courseSelect,
  } as const;

  const adminSelect = {
    id: true,
    email: true,
    nameAz: true,
    nameRu: true,
    nameEn: true,
    bioAz: true,
    bioRu: true,
    bioEn: true,
    photo: true,
    specialization: true,
    linkedin: true,
    github: true,
    website: true,
    isActive: true,
    isPublic: true,
    mustChangePassword: true,
    order: true,
    createdAt: true,
    courses: courseSelect,
    _count: { select: { courses: true } },
  } as const;

  const publicWhere = { isActive: true, isPublic: true };

  // GET / - List teachers (public: visible ones without e-mail; admin: all with e-mail)
  server.get('/', { preHandler: adminScope ? [adminAuth] : [] }, async (request, reply) => {
    const orderBy = [{ order: 'asc' as const }, { createdAt: 'desc' as const }];
    if (adminScope) {
      const teachers = await server.prisma.teacher.findMany({ select: adminSelect, orderBy });
      return reply.send({ success: true, data: teachers });
    }
    const teachers = await server.prisma.teacher.findMany({ where: publicWhere, select: publicSelect, orderBy });
    return reply.send({ success: true, data: teachers });
  });

  // GET /:id - Get teacher by ID (public: only a visible teacher, without e-mail; admin: full card)
  server.get('/:id', { preHandler: adminScope ? [adminAuth] : [] }, async (request, reply) => {
    const { id } = request.params as { id: string };

    const teacher = adminScope
      ? await server.prisma.teacher.findUnique({ where: { id }, select: adminSelect })
      : await server.prisma.teacher.findFirst({ where: { id, ...publicWhere }, select: publicSelect });

    if (!teacher) {
      return reply.status(404).send({ success: false, message: 'Teacher not found' });
    }

    return reply.send({ success: true, data: teacher });
  });

  // POST / - Create teacher (admin auth)
  server.post('/', { preHandler: [adminAuth] }, async (request, reply) => {
    const body = request.body as {
      nameAz: string;
      nameRu: string;
      nameEn: string;
      bioAz?: string;
      bioRu?: string;
      bioEn?: string;
      photo?: string;
      specialization?: string;
      linkedin?: string;
      github?: string;
      website?: string;
      isActive?: boolean;
      order?: number;
      email?: string;
      password?: string;
      courseIds?: string[];
      isPublic?: boolean;
      mustChangePassword?: boolean;
    };

    const { courseIds, password, mustChangePassword, ...teacherData } = body;
    if (teacherData.email) teacherData.email = teacherData.email.toLowerCase().trim();
    if (teacherData.isPublic !== undefined) teacherData.isPublic = !!teacherData.isPublic;

    // Hash password if provided (for teacher portal access). An admin-issued password is temporary:
    // the teacher must change it on first login unless the admin unticks the checkbox.
    let hashedPassword: string | undefined;
    if (password) {
      hashedPassword = await bcrypt.hash(password, 10);
    }

    const teacher = await server.prisma.teacher.create({
      data: {
        ...teacherData,
        password: hashedPassword,
        mustChangePassword: !!password && mustChangePassword !== false,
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
      },
    });

    // Exclude password / lockout state from response
    const { password: _, failedLoginAttempts: _f, lockedUntil: _l, ...teacherWithoutPassword } = teacher as any;

    return reply.status(201).send({ success: true, data: teacherWithoutPassword });
  });

  // PUT /:id - Update teacher (admin auth)
  server.put('/:id', { preHandler: [adminAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as {
      nameAz?: string;
      nameRu?: string;
      nameEn?: string;
      bioAz?: string;
      bioRu?: string;
      bioEn?: string;
      photo?: string;
      specialization?: string;
      linkedin?: string;
      github?: string;
      website?: string;
      isActive?: boolean;
      order?: number;
      email?: string;
      password?: string;
      courseIds?: string[];
      isPublic?: boolean;
      mustChangePassword?: boolean;
    };

    const existing = await server.prisma.teacher.findUnique({ where: { id } });
    if (!existing) {
      return reply.status(404).send({ success: false, message: 'Teacher not found' });
    }

    const { courseIds, password, mustChangePassword, ...teacherData } = body;
    // Never let the admin form write account internals through the spread
    delete (teacherData as any).failedLoginAttempts;
    delete (teacherData as any).lockedUntil;
    delete (teacherData as any).id;
    if (teacherData.email) teacherData.email = teacherData.email.toLowerCase().trim();
    if (teacherData.isPublic !== undefined) teacherData.isPublic = !!teacherData.isPublic;

    // Hash password if a new one is provided; a password set by the admin is temporary by default
    let updateData: any = { ...teacherData };
    if (password) {
      updateData.password = await bcrypt.hash(password, 10);
      updateData.mustChangePassword = mustChangePassword !== false;
    } else if (mustChangePassword !== undefined && existing.password) {
      updateData.mustChangePassword = !!mustChangePassword;
    }

    // If courseIds are provided, replace course associations
    if (courseIds !== undefined) {
      await server.prisma.teacherCourse.deleteMany({ where: { teacherId: id } });
      if (courseIds.length > 0) {
        await server.prisma.teacherCourse.createMany({
          data: courseIds.map((courseId) => ({ teacherId: id, courseId })),
        });
      }
    }

    const teacher = await server.prisma.teacher.update({
      where: { id },
      data: updateData,
      include: {
        courses: {
          include: {
            course: true,
          },
        },
      },
    });

    // A password set by the admin or a deactivation ends every session of the teacher
    if (password || (teacherData.isActive === false && existing.isActive)) {
      await revokeUserSessions(server.prisma, id, 'teacher');
    }

    // Exclude password / lockout state from response
    const { password: _, failedLoginAttempts: _f, lockedUntil: _l, ...teacherWithoutPassword } = teacher as any;

    return reply.send({ success: true, data: teacherWithoutPassword });
  });

  // DELETE /:id - Delete teacher (admin auth)
  server.delete('/:id', { preHandler: [adminAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };

    const existing = await server.prisma.teacher.findUnique({ where: { id } });
    if (!existing) {
      return reply.status(404).send({ success: false, message: 'Teacher not found' });
    }

    await server.prisma.teacher.delete({ where: { id } });

    return reply.send({ success: true, message: 'Teacher deleted successfully' });
  });
}
