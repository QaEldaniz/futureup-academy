import { FastifyInstance } from 'fastify';
import { studentAuth } from '../middleware/auth.middleware.js';
import { awardXP } from '../utils/gamification.js';
import { logServerEvent } from '../utils/events.js';
import { studentAccess, lessonNumbers, LOCKED_MESSAGE, progressFromAccess, GroupProgress } from '../utils/lesson-access.js';
import { gradeFeed, gradeAverage } from '../utils/grade-feed.js';
import { studentDeadline } from '../utils/deadlines.js';
import { studentTodo } from '../utils/student-todo.js';
import { recordStudySafe, habitView } from '../utils/habit.js';
import { advanceSelfPaced, paceOf } from '../utils/self-paced.js';

/** XP for completing a lesson. */
const LESSON_XP = 10;

export async function studentPortalRoutes(server: FastifyInstance) {
  // All routes require student authentication
  server.addHook('preHandler', studentAuth);

  // GET /me — student profile with enrolled courses
  server.get('/me', async (request, reply) => {
    const { id } = request.user;

    const student = await server.prisma.student.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        photo: true,
        createdAt: true,
        lastLoginAt: true,
        isTest: true,
        courses: {
          select: {
            status: true,
            startDate: true,
            course: {
              select: {
                id: true, slug: true,
                titleAz: true, titleRu: true, titleEn: true,
                image: true, level: true, audience: true,
              },
            },
          },
          where: { status: 'ACTIVE' },
        },
      },
    });

    if (!student) {
      return reply.status(404).send({ success: false, message: 'Student not found' });
    }

    // Self-paced enrollments (no teacher / live lessons): the web hides Attendance and Schedule when every
    // active course is self-paced
    const selfPacedCourseIds = (await server.prisma.studentCourse.findMany({
      where: { studentId: id, status: 'ACTIVE', group: { selfPaced: true } },
      select: { courseId: true, group: { select: { courseId: true } } },
    })).filter((e) => e.group?.courseId === e.courseId).map((e) => e.courseId);
    const selfPacedOnly = !student.isTest && student.courses.length > 0 && student.courses.every((c) => selfPacedCourseIds.includes(c.course.id));

    const { isTest: _t, ...rest } = student;
    return reply.send({ success: true, data: { ...rest, selfPacedCourseIds, selfPacedOnly } });
  });

  // GET /todo?limit= — «Сделать сейчас»: required assignments not handed in / returned + unpassed quizzes of
  // opened lessons, across the active courses (utils/student-todo.ts). limit 1..20, default 5.
  server.get('/todo', async (request, reply) => {
    const q = request.query as { limit?: string };
    const limit = Math.min(20, Math.max(1, Number.parseInt(q.limit || '', 10) || 5));
    return reply.send({ success: true, data: await studentTodo(server.prisma, request.user.id, { limit }) });
  });

  // GET /courses — my courses with progress
  server.get('/courses', async (request, reply) => {
    const { id } = request.user;

    const enrollments = await server.prisma.studentCourse.findMany({
      where: { studentId: id },
      include: {
        course: {
          select: {
            id: true, slug: true,
            titleAz: true, titleRu: true, titleEn: true,
            shortDescAz: true, shortDescRu: true, shortDescEn: true,
            image: true, level: true, duration: true, audience: true,
            category: { select: { id: true, nameAz: true, nameRu: true, nameEn: true } },
            _count: { select: { lessons: { where: { isPublished: true } } } },
            // Needed by the student messages page to start a chat with the course teacher
            teachers: { where: { teacher: { isTest: false } }, select: { teacher: { select: { id: true, nameAz: true, nameRu: true, nameEn: true, photo: true } } } },
          },
        },
      },
      orderBy: { startDate: 'desc' },
    });

    // Get course progress for each enrollment
    const courseIds = enrollments.map((e) => e.courseId);
    const progressList = await server.prisma.courseProgress.findMany({
      where: { studentId: id, courseId: { in: courseIds } },
    });

    const progressMap = new Map(progressList.map((p) => [p.courseId, p]));

    // Next lesson per course = first lesson (group order) that is opened for the student's group and not completed
    const nextLessons = new Map<string, unknown>();
    const openCounts = new Map<string, number>();
    const groupProgress = new Map<string, GroupProgress>();
    const noGroup = new Set<string>();
    const selfPaced = new Set<string>();
    for (const cid of courseIds) {
      const access = await studentAccess(server.prisma, id, cid);
      if (access.noGroup) noGroup.add(cid);
      if (access.selfPaced) selfPaced.add(cid);
      openCounts.set(cid, access.openIds.size);
      groupProgress.set(cid, await progressFromAccess(server.prisma, id, access));
      const openOrdered = access.ordered.filter((r) => r.open).map((r) => r.lessonId);
      if (!openOrdered.length) { nextLessons.set(cid, null); continue; }
      const done = new Set((await server.prisma.lessonProgress.findMany({
        where: { studentId: id, lessonId: { in: openOrdered }, status: 'COMPLETED' },
        select: { lessonId: true },
      })).map((p) => p.lessonId));
      const nextId = openOrdered.find((lid) => !done.has(lid));
      nextLessons.set(cid, nextId
        ? await server.prisma.lesson.findUnique({ where: { id: nextId }, select: { id: true, titleAz: true, titleRu: true, titleEn: true } })
        : null);
    }

    const data = enrollments.map((e) => ({
      ...e,
      // percentage = completed / lessons opened for the student's group (not all lessons of the course)
      progress: {
        ...(progressMap.get(e.courseId) || { lastAccessedAt: null }),
        ...groupProgress.get(e.courseId)!,
      },
      nextLesson: nextLessons.get(e.courseId) ?? null,
      openLessons: openCounts.get(e.courseId) ?? 0,
      // Not in a group of the course yet: no lessons are open («Вас ещё не добавили в группу»)
      noGroup: noGroup.has(e.courseId),
      // Self-paced group: lessons unlock one by one, no deadlines; `pace` = soft recommended pace
      selfPaced: selfPaced.has(e.courseId),
      pace: selfPaced.has(e.courseId)
        ? paceOf(e.startDate, groupProgress.get(e.courseId)!.completed, groupProgress.get(e.courseId)!.total)
        : null,
    }));

    return reply.send({ success: true, data });
  });

  // GET /courses/:courseId — course detail with lessons & progress
  server.get('/courses/:courseId', async (request, reply) => {
    const { id } = request.user;
    const { courseId } = request.params as { courseId: string };

    // Verify student is enrolled
    const enrollment = await server.prisma.studentCourse.findUnique({
      where: { studentId_courseId: { studentId: id, courseId } },
    });

    if (!enrollment) {
      return reply.status(403).send({ success: false, message: 'Not enrolled in this course' });
    }

    const course = await server.prisma.course.findUnique({
      where: { id: courseId },
      include: {
        category: { select: { id: true, nameAz: true, nameRu: true, nameEn: true } },
        teachers: {
          where: { teacher: { isTest: false } },
          include: {
            teacher: {
              select: { id: true, nameAz: true, nameRu: true, nameEn: true, photo: true, specialization: true },
            },
          },
        },
        lessons: {
          where: { isPublished: true },
          orderBy: { order: 'asc' },
          select: {
            id: true, titleAz: true, titleRu: true, titleEn: true,
            descAz: true, descRu: true, descEn: true, order: true,
            _count: { select: { materials: true } },
          },
        },
      },
    });

    if (!course) {
      return reply.status(404).send({ success: false, message: 'Course not found' });
    }

    // Group order + access: closed lessons show only number and title
    const access = await studentAccess(server.prisma, id, courseId);
    const numbers = await lessonNumbers(server.prisma, courseId);
    const byId = new Map(course.lessons.map((l) => [l.id, l]));

    // Get lesson progress
    const lessonIds = course.lessons.map((l) => l.id);
    const lessonProgress = await server.prisma.lessonProgress.findMany({
      where: { studentId: id, lessonId: { in: lessonIds } },
    });
    const lessonProgressMap = new Map(lessonProgress.map((p) => [p.lessonId, p]));

    // Get course progress
    const courseProgress = await server.prisma.courseProgress.findUnique({
      where: { studentId_courseId: { studentId: id, courseId } },
    });

    const lessonsWithProgress = access.ordered
      .filter((r) => byId.has(r.lessonId))
      .map((r) => {
        const l = byId.get(r.lessonId)!;
        const number = numbers.get(l.id) || String(l.order);
        if (!r.open) {
          return { id: l.id, titleAz: l.titleAz, titleRu: l.titleRu, titleEn: l.titleEn, number, locked: true };
        }
        return {
          ...l,
          number,
          locked: false,
          openedAt: r.openedAt,
          progress: lessonProgressMap.get(l.id) || { status: 'NOT_STARTED', completedAt: null, timeSpentSec: 0 },
        };
      });

    return reply.send({
      success: true,
      data: {
        ...course,
        lessons: lessonsWithProgress,
        openLessons: access.openIds.size,
        // Real student without a group of this course: nothing is open until the school assigns a group
        noGroup: access.noGroup,
        // Self-paced group: the next lesson opens when this one is done (no teacher, no deadlines)
        selfPaced: !!access.selfPaced,
        enrollment,
        // percentage = completed / lessons opened for the student's group
        courseProgress: { ...(courseProgress || { lastAccessedAt: null }), ...(await progressFromAccess(server.prisma, id, access)) },
      },
    });
  });

  // GET /courses/:courseId/lessons/:lessonId — lesson with materials
  server.get('/courses/:courseId/lessons/:lessonId', async (request, reply) => {
    const { id } = request.user;
    const { courseId, lessonId } = request.params as { courseId: string; lessonId: string };

    // Verify enrollment
    const enrollment = await server.prisma.studentCourse.findUnique({
      where: { studentId_courseId: { studentId: id, courseId } },
    });
    if (!enrollment) {
      return reply.status(403).send({ success: false, message: 'Not enrolled in this course' });
    }

    // Closed for the student's group -> 403 (no title, materials, tasks or quizzes)
    const access = await studentAccess(server.prisma, id, courseId);
    if (access.ordered.some((r) => r.lessonId === lessonId) && !access.openIds.has(lessonId)) {
      return reply.status(403).send({ success: false, locked: true, ...(access.noGroup ? { noGroup: true } : {}), message: LOCKED_MESSAGE });
    }

    const lesson = await server.prisma.lesson.findFirst({
      where: { id: lessonId, courseId, isPublished: true },
      include: {
        materials: { orderBy: { order: 'asc' } },
        course: {
          select: { id: true, titleAz: true, titleRu: true, titleEn: true },
        },
        // The lesson's own homework and quiz, with this student's status
        // required first, then optional («Доп.»), each in creation order
        assignments: {
          where: { isActive: true },
          orderBy: [{ isOptional: 'asc' }, { createdAt: 'asc' }],
          select: {
            id: true, title: true, dueDate: true, maxScore: true, isOptional: true,
            submissions: { where: { studentId: id }, select: { status: true, grade: true } },
          },
        },
        quizzes: {
          where: { isActive: true, isPublished: true },
          orderBy: { createdAt: 'asc' },
          select: {
            id: true, title: true, timeLimit: true, passingScore: true, maxAttempts: true,
            _count: { select: { questions: true } },
            attempts: {
              where: { studentId: id },
              orderBy: { score: { sort: 'desc', nulls: 'last' } },
              take: 1,
              select: { score: true, status: true },
            },
          },
        },
      },
    });

    if (!lesson) {
      return reply.status(404).send({ success: false, message: 'Lesson not found' });
    }

    // Get progress
    const progress = await server.prisma.lessonProgress.findUnique({
      where: { studentId_lessonId: { studentId: id, lessonId } },
    });

    // Prev/next in the group order, skipping lessons that are not opened for the group
    const openOrdered = access.ordered.filter((r) => r.open).map((r) => r.lessonId);
    const navLessons = await server.prisma.lesson.findMany({
      where: { id: { in: openOrdered } },
      select: { id: true, titleAz: true, titleRu: true, titleEn: true, order: true },
    });
    const navById = new Map(navLessons.map((l) => [l.id, l]));
    const openIndex = openOrdered.indexOf(lessonId);
    const prevLesson = openIndex > 0 ? navById.get(openOrdered[openIndex - 1]) ?? null : null;
    const nextLesson = openIndex >= 0 && openIndex < openOrdered.length - 1 ? navById.get(openOrdered[openIndex + 1]) ?? null : null;
    const currentIndex = access.ordered.findIndex((r) => r.lessonId === lessonId);
    const allLessons = access.ordered;
    const numbers = await lessonNumbers(server.prisma, courseId);

    // The teacher's lesson plan is never shown to students
    const { teacherGuide: _teacherOnly, ...lessonForStudent } = lesson;

    logServerEvent(server.prisma, request, { type: 'lesson_view', courseId, lessonId });

    return reply.send({
      success: true,
      data: {
        ...lessonForStudent,
        // dueDate = effective deadline for the student's group (assignment's own ?? the group's lesson deadline)
        assignments: lesson.assignments.map((a) => ({
          ...a, ...studentDeadline({ dueDate: a.dueDate, lessonId, isOptional: a.isOptional }, access, a.submissions[0]?.status),
        })),
        number: numbers.get(lessonId) || String(lesson.order),
        // Lesson quizzes follow the lesson (already open here)
        progress: progress || { status: 'NOT_STARTED', completedAt: null, timeSpentSec: 0 },
        navigation: { prev: prevLesson, next: nextLesson, total: allLessons.length, current: currentIndex + 1 },
      },
    });
  });

  // POST /courses/:courseId/lessons/:lessonId/progress — update lesson progress
  server.post('/courses/:courseId/lessons/:lessonId/progress', async (request, reply) => {
    const { id } = request.user;
    const { courseId, lessonId } = request.params as { courseId: string; lessonId: string };
    const { status, timeSpentSec } = request.body as {
      status?: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';
      timeSpentSec?: number;
    };

    // Verify enrollment
    const enrollment = await server.prisma.studentCourse.findUnique({
      where: { studentId_courseId: { studentId: id, courseId } },
    });
    if (!enrollment) {
      return reply.status(403).send({ success: false, message: 'Not enrolled in this course' });
    }

    // The lesson must be a published lesson of this course (no progress/XP for other courses' lessons)
    const lessonInCourse = await server.prisma.lesson.findFirst({
      where: { id: lessonId, courseId, isPublished: true },
      select: { id: true },
    });
    if (!lessonInCourse) {
      return reply.status(404).send({ success: false, message: 'Lesson not found' });
    }
    const progressAccess = await studentAccess(server.prisma, id, courseId);
    if (!progressAccess.openIds.has(lessonId)) {
      return reply.status(403).send({ success: false, locked: true, message: LOCKED_MESSAGE });
    }

    // Upsert lesson progress
    const now = new Date();
    const progressRow = await server.prisma.lessonProgress.upsert({
      where: { studentId_lessonId: { studentId: id, lessonId } },
      create: {
        studentId: id,
        lessonId,
        status: status || 'IN_PROGRESS',
        startedAt: now,
        completedAt: null, // set below by the first-completion claim
        timeSpentSec: timeSpentSec || 0,
      },
      update: {
        ...(status ? { status } : {}),
        ...(timeSpentSec ? { timeSpentSec: { increment: timeSpentSec } } : {}),
      },
    });
    // First completion ever, decided atomically (concurrent POSTs or COMPLETED → IN_PROGRESS → COMPLETED
    // toggling cannot complete a lesson twice): completedAt is set once and kept.
    let justCompleted = false;
    let progress = progressRow;
    if (status === 'COMPLETED') {
      const claim = await server.prisma.lessonProgress.updateMany({
        where: { studentId: id, lessonId, completedAt: null },
        data: { completedAt: now },
      });
      justCompleted = claim.count === 1;
      if (justCompleted) progress = { ...progressRow, completedAt: now };
    }

    // Self-paced group: a lesson without quiz / required assignment unlocks the next one when marked done
    if (progressAccess.selfPaced && status === 'COMPLETED') {
      try {
        await advanceSelfPaced(server.prisma, id, courseId);
      } catch (err) {
        request.log.warn({ err }, 'self-paced advance failed');
      }
    }

    // Recalculate course progress: completed / lessons opened for the student's group
    const { percentage } = await progressFromAccess(server.prisma, id, progressAccess);

    await server.prisma.courseProgress.upsert({
      where: { studentId_courseId: { studentId: id, courseId } },
      create: { studentId: id, courseId, percentage, lastAccessedAt: now },
      update: { percentage, lastAccessedAt: now },
    });

    // First completion only: XP (once per lesson; badges are checked in the background, after the
    // response), the daily goal / streak, and the data of the celebration screen.
    let celebration: Record<string, unknown> | undefined;
    if (justCompleted) {
      const xpBefore = (await server.prisma.student.findUnique({ where: { id }, select: { xpTotal: true } }))?.xpTotal ?? 0;
      awardXP(id, LESSON_XP, 'lesson_completed', lessonId).catch(() => {});
      const study = await recordStudySafe(server.prisma, id, { lessons: 1 }, request.log);
      const [habit, numbers] = await Promise.all([
        study ? habitView(server.prisma, id).catch(() => null) : Promise.resolve(null),
        lessonNumbers(server.prisma, courseId),
      ]);
      celebration = {
        xpAwarded: LESSON_XP,
        totalXp: xpBefore + LESSON_XP,
        streak: habit?.streak ?? 0,
        goalMet: habit?.today.goalMet ?? false,
        lessonNumber: numbers.get(lessonId) ?? null,
      };
    }

    return reply.send({ success: true, data: { progress, coursePercentage: percentage, ...(celebration ? { celebration } : {}) } });
  });

  // GET /certificates — my certificates
  server.get('/certificates', async (request, reply) => {
    const { id } = request.user;

    const certificates = await server.prisma.certificate.findMany({
      where: { studentId: id, status: 'ACTIVE' },
      include: {
        course: {
          select: { id: true, titleAz: true, titleRu: true, titleEn: true, image: true },
        },
        teacher: {
          select: { id: true, nameAz: true, nameRu: true, nameEn: true, photo: true },
        },
      },
      orderBy: { issueDate: 'desc' },
    });

    return reply.send({ success: true, data: certificates });
  });

  // GET /attendance — my attendance records
  server.get('/attendance', async (request, reply) => {
    const { id } = request.user;
    const { courseId } = request.query as { courseId?: string };

    const where: any = { studentId: id };
    if (courseId) where.courseId = courseId;

    const data = await server.prisma.attendance.findMany({
      where,
      include: {
        course: { select: { id: true, titleAz: true, titleRu: true, titleEn: true } },
      },
      orderBy: { date: 'desc' },
    });

    // Calculate summary
    const total = data.length;
    const present = data.filter((a) => a.status === 'PRESENT').length;
    const absent = data.filter((a) => a.status === 'ABSENT').length;
    const late = data.filter((a) => a.status === 'LATE').length;
    const excused = data.filter((a) => a.status === 'EXCUSED').length;
    const rate = total > 0 ? Math.round(((present + late) / total) * 100) : 0;

    return reply.send({
      success: true,
      data,
      summary: { total, present, absent, late, excused, rate },
    });
  });

  // GET /grades — my grades
  server.get('/grades', async (request, reply) => {
    const { id } = request.user;
    const { courseId, type } = request.query as { courseId?: string; type?: string };

    // Manual grades + best quiz attempt per quiz (LESSON/EXAM) + graded assignments
    const data = await gradeFeed(server.prisma, { studentId: id, courseId, type });
    const avg = gradeAverage(data);

    return reply.send({ success: true, data, average: avg });
  });

  // GET /notifications — placeholder for future notifications
  server.get('/notifications', async (request, reply) => {
    // For now return teacher comments as "notifications"
    const { id } = request.user;

    const comments = await server.prisma.teacherComment.findMany({
      where: { studentId: id },
      include: {
        teacher: {
          select: { nameAz: true, nameRu: true, nameEn: true, photo: true },
        },
        course: {
          select: { titleAz: true, titleRu: true, titleEn: true },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });

    return reply.send({ success: true, data: comments });
  });

  // GET /stats — student's grades and attendance grouped by month (last 6 months)
  server.get('/stats', async (request, reply) => {
    const { id } = request.user;

    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
    sixMonthsAgo.setDate(1);
    sixMonthsAgo.setHours(0, 0, 0, 0);

    const [gradesRaw, attendanceRaw] = await Promise.all([
      server.prisma.grade.findMany({
        where: { studentId: id, createdAt: { gte: sixMonthsAgo } },
        select: { value: true, maxValue: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      }),
      server.prisma.attendance.findMany({
        where: { studentId: id, date: { gte: sixMonthsAgo } },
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
}
