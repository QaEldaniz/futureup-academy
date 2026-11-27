import { FastifyInstance } from 'fastify';
import { activitySummaryFor } from '../utils/activity.js';
import { parentAuth } from '../middleware/auth.middleware.js';
import { studentAccess, studentProgress, progressFromAccess, lessonNumbers, GroupProgress } from '../utils/lesson-access.js';

export async function parentPortalRoutes(server: FastifyInstance) {
  // All routes require parent authentication
  server.addHook('preHandler', parentAuth);

  // GET /me — parent profile + children list
  server.get('/me', async (request, reply) => {
    const { id } = request.user;

    const parent = await server.prisma.parent.findUnique({
      where: { id },
      select: {
        id: true, email: true,
        nameAz: true, nameRu: true, nameEn: true,
        phone: true, avatar: true, createdAt: true, lastLoginAt: true,
        children: {
          include: {
            student: {
              select: {
                id: true, name: true, email: true, photo: true,
                courses: {
                  where: { status: 'ACTIVE' },
                  select: {
                    course: {
                      select: { id: true, titleAz: true, titleRu: true, titleEn: true, image: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!parent) {
      return reply.status(404).send({ success: false, message: 'Parent not found' });
    }

    return reply.send({ success: true, data: parent });
  });

  // GET /children — children with courses and overall progress
  server.get('/children', async (request, reply) => {
    const { id } = request.user;

    const links = await server.prisma.studentParent.findMany({
      where: { parentId: id },
      include: {
        student: {
          select: {
            id: true, name: true, email: true, photo: true, lastLoginAt: true,
            courses: {
              include: {
                course: {
                  select: { id: true, titleAz: true, titleRu: true, titleEn: true, image: true, level: true },
                },
              },
            },
            courseProgress: true,
          },
        },
      },
    });

    // Time on site (7 days) per child
    const activity = await activitySummaryFor(server.prisma, links.map((l) => l.student.id));

    // Course progress = completed / lessons opened for the child's group in that course
    const groupProgress = new Map<string, GroupProgress>();
    for (const link of links) {
      for (const c of link.student.courses.filter((x) => x.status === 'ACTIVE')) {
        groupProgress.set(`${link.student.id}:${c.courseId}`, await studentProgress(server.prisma, link.student.id, c.courseId));
      }
    }

    const children = links.map((link) => {
      const student = link.student;
      const activeCourses = student.courses.filter((c) => c.status === 'ACTIVE');
      const progressMap = new Map(activeCourses.map((c) => [c.courseId, groupProgress.get(`${student.id}:${c.courseId}`)?.percentage ?? 0]));

      const overallProgress = activeCourses.length > 0
        ? Math.round(activeCourses.reduce((sum, c) => sum + (progressMap.get(c.courseId) || 0), 0) / activeCourses.length)
        : 0;

      return {
        studentId: student.id,
        name: student.name,
        email: student.email,
        photo: student.photo,
        lastLoginAt: student.lastLoginAt,
        relation: link.relation,
        canViewAiChats: link.canViewAiChats,
        activity: activity.get(student.id) || null,
        activeCourses: activeCourses.length,
        overallProgress,
        courses: activeCourses.map((c) => ({
          ...c.course,
          status: c.status,
          progress: progressMap.get(c.courseId) || 0,
        })),
      };
    });

    return reply.send({ success: true, data: children });
  });

  // GET /children/:studentId/courses — child's courses with detailed progress
  server.get('/children/:studentId/courses', async (request, reply) => {
    const { id } = request.user;
    const { studentId } = request.params as { studentId: string };

    // Verify parent-child relationship
    const link = await server.prisma.studentParent.findUnique({
      where: { studentId_parentId: { studentId, parentId: id } },
    });
    if (!link) {
      return reply.status(403).send({ success: false, message: 'Access denied' });
    }

    const enrollments = await server.prisma.studentCourse.findMany({
      where: { studentId },
      include: {
        course: {
          select: {
            id: true, titleAz: true, titleRu: true, titleEn: true,
            image: true, level: true, duration: true,
            category: { select: { nameAz: true, nameRu: true, nameEn: true } },
            _count: { select: { lessons: { where: { isPublished: true } } } },
          },
        },
      },
    });

    const courseIds = enrollments.map((e) => e.courseId);
    const progressList = await server.prisma.courseProgress.findMany({
      where: { studentId, courseId: { in: courseIds } },
    });
    const progressMap = new Map(progressList.map((p) => [p.courseId, p]));

    const data = [];
    for (const e of enrollments) {
      const gp = await studentProgress(server.prisma, studentId, e.courseId);
      data.push({
        ...e,
        // percentage = completed / lessons opened for the child's group
        progress: { ...(progressMap.get(e.courseId) || { lastAccessedAt: null }), ...gp },
        openLessons: gp.open,
      });
    }

    return reply.send({ success: true, data });
  });

  // GET /children/:studentId/courses/:courseId — detailed course progress
  server.get('/children/:studentId/courses/:courseId', async (request, reply) => {
    const { id } = request.user;
    const { studentId, courseId } = request.params as { studentId: string; courseId: string };

    // Verify parent-child relationship
    const link = await server.prisma.studentParent.findUnique({
      where: { studentId_parentId: { studentId, parentId: id } },
    });
    if (!link) {
      return reply.status(403).send({ success: false, message: 'Access denied' });
    }

    const course = await server.prisma.course.findUnique({
      where: { id: courseId },
      select: {
        id: true, titleAz: true, titleRu: true, titleEn: true,
        image: true, level: true, duration: true,
        lessons: {
          where: { isPublished: true },
          orderBy: { order: 'asc' },
          select: { id: true, titleAz: true, titleRu: true, titleEn: true, order: true },
        },
      },
    });

    if (!course) {
      return reply.status(404).send({ success: false, message: 'Course not found' });
    }

    // The child must be enrolled in the course
    const enrollment = await server.prisma.studentCourse.findUnique({
      where: { studentId_courseId: { studentId, courseId } },
      select: { status: true },
    });
    if (!enrollment) {
      return reply.status(404).send({ success: false, message: 'Child is not enrolled in this course' });
    }

    // Same locks as the student sees (group order + lessons opened for the child's group).
    // Closed lessons: only number and title, no description/materials/progress.
    const access = await studentAccess(server.prisma, studentId, courseId);
    const numbers = await lessonNumbers(server.prisma, courseId);
    const byId = new Map(course.lessons.map((l) => [l.id, l]));

    const lessonIds = [...access.openIds];
    const lessonProgress = await server.prisma.lessonProgress.findMany({
      where: { studentId, lessonId: { in: lessonIds } },
    });
    const progressMap = new Map(lessonProgress.map((p) => [p.lessonId, p]));

    // Course progress
    const courseProgress = await server.prisma.courseProgress.findUnique({
      where: { studentId_courseId: { studentId, courseId } },
    });

    const lessonsWithProgress = access.ordered
      .filter((r) => byId.has(r.lessonId))
      .map((r) => {
        const l = byId.get(r.lessonId)!;
        const number = numbers.get(l.id) || String(l.order);
        if (!r.open) return { id: l.id, titleAz: l.titleAz, titleRu: l.titleRu, titleEn: l.titleEn, order: l.order, number, locked: true };
        return {
          ...l,
          number,
          locked: false,
          openedAt: r.openedAt,
          progress: progressMap.get(l.id) || { status: 'NOT_STARTED', completedAt: null, timeSpentSec: 0 },
        };
      });

    return reply.send({
      success: true,
      data: {
        ...course,
        lessons: lessonsWithProgress,
        openLessons: access.openIds.size,
        // percentage = completed / lessons opened for the child's group
        courseProgress: { ...(courseProgress || { lastAccessedAt: null }), ...(await progressFromAccess(server.prisma, studentId, access)) },
      },
    });
  });

  // GET /children/:studentId/comments — teacher comments about the child
  server.get('/children/:studentId/comments', async (request, reply) => {
    const { id } = request.user;
    const { studentId } = request.params as { studentId: string };

    // Verify parent-child relationship
    const link = await server.prisma.studentParent.findUnique({
      where: { studentId_parentId: { studentId, parentId: id } },
    });
    if (!link) {
      return reply.status(403).send({ success: false, message: 'Access denied' });
    }

    const comments = await server.prisma.teacherComment.findMany({
      where: { studentId },
      include: {
        teacher: { select: { nameAz: true, nameRu: true, nameEn: true, photo: true } },
        course: { select: { titleAz: true, titleRu: true, titleEn: true } },
        lesson: { select: { titleAz: true, titleRu: true, titleEn: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    return reply.send({ success: true, data: comments });
  });

  // GET /children/:studentId/grades — child's grades
  server.get('/children/:studentId/grades', async (request, reply) => {
    const { id } = request.user;
    const { studentId } = request.params as { studentId: string };

    // Verify parent-child relationship
    const link = await server.prisma.studentParent.findUnique({
      where: { studentId_parentId: { studentId, parentId: id } },
    });
    if (!link) {
      return reply.status(403).send({ success: false, message: 'Access denied' });
    }

    const { courseId } = request.query as { courseId?: string };
    const where: any = { studentId };
    if (courseId) where.courseId = courseId;

    const data = await server.prisma.grade.findMany({
      where,
      include: {
        course: { select: { id: true, titleAz: true, titleRu: true, titleEn: true } },
        lesson: { select: { id: true, titleAz: true, titleRu: true, titleEn: true } },
        teacher: { select: { id: true, nameAz: true, nameRu: true, nameEn: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    // Calculate average
    const avg = data.length > 0
      ? Math.round((data.reduce((sum, g) => sum + (g.value / g.maxValue) * 100, 0) / data.length) * 10) / 10
      : 0;

    return reply.send({ success: true, data, average: avg });
  });

  // GET /children/:studentId/stats — child's grades and attendance grouped by month (last 6 months)
  server.get('/children/:studentId/stats', async (request, reply) => {
    const { id } = request.user;
    const { studentId } = request.params as { studentId: string };

    // Verify parent-child relationship
    const link = await server.prisma.studentParent.findUnique({
      where: { studentId_parentId: { studentId, parentId: id } },
    });
    if (!link) {
      return reply.status(403).send({ success: false, message: 'Access denied' });
    }

    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
    sixMonthsAgo.setDate(1);
    sixMonthsAgo.setHours(0, 0, 0, 0);

    const [gradesRaw, attendanceRaw] = await Promise.all([
      server.prisma.grade.findMany({
        where: { studentId, createdAt: { gte: sixMonthsAgo } },
        select: { value: true, maxValue: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      }),
      server.prisma.attendance.findMany({
        where: { studentId, date: { gte: sixMonthsAgo } },
        select: { status: true, date: true },
        orderBy: { date: 'asc' },
      }),
    ]);

    // Group grades by month
    const gradesByMonth = new Map<string, { sum: number; count: number }>();
    for (const g of gradesRaw) {
      const month = `${g.createdAt.getFullYear()}-${String(g.createdAt.getMonth() + 1).padStart(2, '0')}`;
      const entry = gradesByMonth.get(month) || { sum: 0, count: 0 };
      entry.sum += (g.value / g.maxValue) * 100;
      entry.count += 1;
      gradesByMonth.set(month, entry);
    }

    const grades = Array.from(gradesByMonth.entries()).map(([month, { sum, count }]) => ({
      month,
      avg: Math.round(sum / count),
      count,
    }));

    // Group attendance by month
    const attendanceByMonth = new Map<string, { present: number; absent: number; late: number; excused: number }>();
    for (const a of attendanceRaw) {
      const month = `${a.date.getFullYear()}-${String(a.date.getMonth() + 1).padStart(2, '0')}`;
      const entry = attendanceByMonth.get(month) || { present: 0, absent: 0, late: 0, excused: 0 };
      if (a.status === 'PRESENT') entry.present += 1;
      else if (a.status === 'ABSENT') entry.absent += 1;
      else if (a.status === 'LATE') entry.late += 1;
      else if (a.status === 'EXCUSED') entry.excused += 1;
      attendanceByMonth.set(month, entry);
    }

    const attendance = Array.from(attendanceByMonth.entries()).map(([month, stats]) => {
      const total = stats.present + stats.absent + stats.late + stats.excused;
      return {
        month,
        present: stats.present,
        absent: stats.absent,
        late: stats.late,
        total,
        rate: total > 0 ? Math.round(((stats.present + stats.late) / total) * 100) : 0,
      };
    });

    return reply.send({ success: true, data: { grades, attendance } });
  });

  // GET /children/:studentId/attendance — attendance records
  server.get('/children/:studentId/attendance', async (request, reply) => {
    const { id } = request.user;
    const { studentId } = request.params as { studentId: string };

    // Verify parent-child relationship
    const link = await server.prisma.studentParent.findUnique({
      where: { studentId_parentId: { studentId, parentId: id } },
    });
    if (!link) {
      return reply.status(403).send({ success: false, message: 'Access denied' });
    }

    const { courseId, from, to } = request.query as { courseId?: string; from?: string; to?: string };

    const where: any = { studentId };
    if (courseId) where.courseId = courseId;
    if (from || to) {
      where.date = {};
      if (from) where.date.gte = new Date(from);
      if (to) where.date.lte = new Date(to);
    }

    const attendance = await server.prisma.attendance.findMany({
      where,
      include: {
        course: { select: { titleAz: true, titleRu: true, titleEn: true } },
      },
      orderBy: { date: 'desc' },
    });

    // Summary
    const total = attendance.length;
    const present = attendance.filter((a) => a.status === 'PRESENT').length;
    const absent = attendance.filter((a) => a.status === 'ABSENT').length;
    const late = attendance.filter((a) => a.status === 'LATE').length;
    const excused = attendance.filter((a) => a.status === 'EXCUSED').length;

    return reply.send({
      success: true,
      data: {
        records: attendance,
        summary: { total, present, absent, late, excused, rate: total > 0 ? Math.round(((present + late) / total) * 100) : 0 },
      },
    });
  });
}
