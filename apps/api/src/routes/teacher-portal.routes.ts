import { FastifyInstance, FastifyRequest } from 'fastify';
import { activitySummaryFor } from '../utils/activity.js';
import { MaterialType } from '@prisma/client';
import { teacherAuth, adminOrTeacherAuth } from '../middleware/auth.middleware.js';
import { awardXP } from '../utils/gamification.js';
import { sendEmail, emailAbsentNotice } from '../utils/email.js';
import { courseProgressMap, studentAccess, progressFromAccess, REAL_STUDENT, lessonNumbers } from '../utils/lesson-access.js';
import { gradeFeed } from '../utils/grade-feed.js';
import {
  hidesSelfPaced, NOT_SELF_PACED_ENROLLMENT, notSelfPacedIn, staffEnrollmentWhere, staffSubmissionWhere,
  type Viewer,
} from '../utils/self-paced.js';


/**
 * Ids from `studentIds` that are NOT enrolled in the course (teachers may only act on their course's students).
 * For teachers, students of a self-paced group of the course count as not enrolled (they are invisible to them).
 */
async function notEnrolled(server: FastifyInstance, courseId: string, studentIds: string[], viewer?: Viewer) {
  const unique = [...new Set(studentIds.filter(Boolean))];
  const enrolled = await server.prisma.studentCourse.findMany({
    where: { courseId, studentId: { in: unique }, ...(viewer ? staffEnrollmentWhere(viewer) : {}) },
    select: { studentId: true },
  });
  const ok = new Set(enrolled.map((e) => e.studentId));
  return unique.filter((sid) => !ok.has(sid));
}

export async function teacherPortalRoutes(server: FastifyInstance) {
  // GET /me - Get teacher profile (teacher auth)
  server.get('/me', { preHandler: [teacherAuth] }, async (request, reply) => {
    const { id } = request.user;

    const teacher = await server.prisma.teacher.findUnique({
      where: { id },
      select: {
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
                level: true,
                _count: { select: { students: { where: { student: REAL_STUDENT, AND: [NOT_SELF_PACED_ENROLLMENT] } } } },
              },
            },
          },
        },
      },
    });

    if (!teacher) {
      return reply.status(404).send({ success: false, message: 'Teacher not found' });
    }

    return reply.send({ success: true, data: teacher });
  });

  // GET /students - Get teacher's students (from their courses) or all students for admin
  server.get('/students', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const isAdmin = request.user.type === 'admin';
    const {
      page = '1',
      limit = '10',
      search,
      courseId,
    } = request.query as {
      page?: string;
      limit?: string;
      search?: string;
      courseId?: string;
    };

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(50, Math.max(1, parseInt(limit, 10) || 10));
    const skip = (pageNum - 1) * limitNum;

    let teacherCourseIds: string[] = [];

    if (!isAdmin) {
      // Get courses this teacher teaches
      const teacherCourses = await server.prisma.teacherCourse.findMany({
        where: { teacherId: id },
        select: { courseId: true },
      });

      teacherCourseIds = teacherCourses.map((tc) => tc.courseId);

      if (teacherCourseIds.length === 0) {
        return reply.send({
          success: true,
          data: [],
          total: 0,
          page: pageNum,
          limit: limitNum,
          totalPages: 0,
        });
      }
    }

    // Test accounts (Student.isTest) never appear in teacher lists
    const where: any = { isTest: false };

    if (!isAdmin) {
      // self-paced enrollments are not the teacher's students
      where.courses = {
        some: {
          courseId: courseId
            ? { in: teacherCourseIds.includes(courseId) ? [courseId] : [] }
            : { in: teacherCourseIds },
          AND: [NOT_SELF_PACED_ENROLLMENT],
        },
      };
    } else if (courseId) {
      where.courses = {
        some: { courseId },
      };
    }

    if (search) {
      where.AND = [
        {
          OR: [
            { name: { contains: search, mode: 'insensitive' } },
            { email: { contains: search, mode: 'insensitive' } },
          ],
        },
      ];
    }

    const [data, total] = await Promise.all([
      server.prisma.student.findMany({
        where,
        include: {
          courses: {
            ...(isAdmin ? {} : { where: { courseId: { in: teacherCourseIds }, AND: [NOT_SELF_PACED_ENROLLMENT] } }),
            include: {
              course: {
                select: {
                  id: true,
                  titleAz: true,
                  titleRu: true,
                  titleEn: true,
                },
              },
              // Group of the student in this course (null = not in a group)
              group: { select: { id: true, name: true, isDefault: true, selfPaced: true } },
            },
          },
        },
        orderBy: { name: 'asc' },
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

  // GET /courses - Get teacher's courses or all courses for admin
  server.get('/courses', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const isAdmin = request.user.type === 'admin';

    if (isAdmin) {
      // Admin (ADMIN / SUPER_ADMIN / EDITOR) works on every course in the teacher LMS:
      // active courses first, inactive (hidden from the site, still taught) after them, flagged by isActive
      const courses = await server.prisma.course.findMany({
        orderBy: [{ isActive: 'desc' }, { order: 'asc' }, { createdAt: 'asc' }],
        include: {
          category: true,
          _count: {
            select: {
              students: { where: { student: REAL_STUDENT } },
              certificates: { where: { student: REAL_STUDENT } },
            },
          },
        },
      });

      return reply.send({ success: true, data: courses });
    }

    const teacherCourses = await server.prisma.teacherCourse.findMany({
      where: { teacherId: id },
      include: {
        course: {
          include: {
            category: true,
            _count: {
              select: {
                students: { where: { student: REAL_STUDENT, AND: [NOT_SELF_PACED_ENROLLMENT] } },
                certificates: { where: { student: REAL_STUDENT } },
              },
            },
          },
        },
      },
    });

    const courses = teacherCourses.map((tc) => tc.course);

    return reply.send({ success: true, data: courses });
  });

  // GET /review-queue — «На проверку»: submissions waiting for a grade (SUBMITTED / LATE; a resubmission after
  // RETURNED is SUBMITTED / LATE again), oldest first. Teacher: courses they teach; admin: every course (same
  // scope as GET /courses). Test students are excluded. ?courseId= narrows down, ?limit= (1..200, default 50).
  server.get('/review-queue', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const isAdmin = request.user.type === 'admin';
    const q = request.query as { courseId?: string; limit?: string };
    const limit = Math.min(200, Math.max(1, Number.parseInt(q.limit || '', 10) || 50));

    let courseFilter: { in: string[] } | string | undefined;
    if (!isAdmin) {
      const own = (await server.prisma.teacherCourse.findMany({ where: { teacherId: id }, select: { courseId: true } }))
        .map((tc) => tc.courseId);
      if (q.courseId && !own.includes(q.courseId)) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
      courseFilter = q.courseId || { in: own };
    } else if (q.courseId) courseFilter = q.courseId;

    // Teachers never see submissions of self-paced students (graded by AI, reviewed by admins)
    const hidden = await staffSubmissionWhere(server.prisma, request.user, typeof courseFilter === 'string' ? [courseFilter] : courseFilter?.in);
    const where = {
      status: { in: ['SUBMITTED', 'LATE'] as Array<'SUBMITTED' | 'LATE'> },
      student: REAL_STUDENT,
      ...(courseFilter ? { assignment: { courseId: courseFilter } } : {}),
      ...hidden,
    };
    const [total, rows] = await Promise.all([
      server.prisma.assignmentSubmission.count({ where }),
      server.prisma.assignmentSubmission.findMany({
        where,
        orderBy: [{ submittedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
        take: limit,
        select: {
          id: true, status: true, submittedAt: true, aiState: true,
          student: { select: { id: true, name: true, photo: true } },
          assignment: {
            select: {
              id: true, title: true, courseId: true, maxScore: true, isOptional: true,
              course: { select: { id: true, titleAz: true, titleRu: true, titleEn: true } },
              lesson: { select: { id: true, titleAz: true, titleRu: true, titleEn: true } },
            },
          },
        },
      }),
    ]);

    // Group of each student in the submission's course (real groups only)
    const enrollments = rows.length
      ? await server.prisma.studentCourse.findMany({
          where: { OR: rows.map((r) => ({ studentId: r.student.id, courseId: r.assignment.courseId })) },
          select: { studentId: true, courseId: true, group: { select: { id: true, name: true, courseId: true, isDefault: true, selfPaced: true } } },
        })
      : [];
    const groupOf = new Map(enrollments.map((e) => [
      `${e.studentId}:${e.courseId}`,
      e.group && e.group.courseId === e.courseId && !e.group.isDefault ? { id: e.group.id, name: e.group.name, selfPaced: e.group.selfPaced } : null,
    ]));

    return reply.send({
      success: true,
      data: {
        total,
        items: rows.map((r) => ({
          submissionId: r.id,
          status: r.status,
          submittedAt: r.submittedAt,
          // self-paced (admins only): AI grading state of this version (null / PENDING / FAILED …)
          aiState: r.aiState,
          student: r.student,
          assignment: { id: r.assignment.id, title: r.assignment.title, maxScore: r.assignment.maxScore, isOptional: r.assignment.isOptional },
          course: r.assignment.course,
          lesson: r.assignment.lesson,
          group: groupOf.get(`${r.student.id}:${r.assignment.courseId}`) ?? null,
          // the grading UI: the assignment's submissions with this one's grade dialog open
          link: `/lms/teacher/courses/${r.assignment.courseId}/assignments?assignment=${r.assignment.id}&submission=${r.id}`,
        })),
      },
    });
  });

  // GET /courses/:courseId - Course detail with students and progress
  server.get('/courses/:courseId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { courseId } = request.params as { courseId: string };

    // Verify teacher has access to this course (admin skips check)
    if (request.user.type !== 'admin') {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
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

    // Get enrolled students with progress (teachers: without self-paced students)
    const enrollments = await server.prisma.studentCourse.findMany({
      where: { courseId, student: REAL_STUDENT, ...staffEnrollmentWhere(request.user) },
      include: {
        student: { select: { id: true, name: true, email: true, photo: true } },
        group: { select: { id: true, name: true, isDefault: true, courseId: true, selfPaced: true } },
      },
    });

    // progress = completed / lessons opened for the student's group
    const studentIds = enrollments.map((e) => e.student.id);
    const progressMap = await courseProgressMap(server.prisma, courseId, studentIds);

    const students = enrollments.map((e) => {
      const g = e.group && e.group.courseId === courseId && !e.group.isDefault ? e.group : null;
      const p = progressMap.get(e.student.id);
      return {
        student: e.student,
        status: e.status,
        group: g ? { id: g.id, name: g.name, selfPaced: g.selfPaced } : null,
        progress: p?.percentage ?? 0,
        completedLessons: p?.completed ?? 0,
        openLessons: p?.open ?? 0,
      };
    });

    return reply.send({ success: true, data: { course, students } });
  });

  // GET /courses/:courseId/students - Get enrolled students for a course
  server.get('/courses/:courseId/students', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { courseId } = request.params as { courseId: string };

    // Verify teacher has access (admin skips check)
    if (request.user.type !== 'admin') {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    const enrollments = await server.prisma.studentCourse.findMany({
      where: { courseId, student: REAL_STUDENT, ...staffEnrollmentWhere(request.user) },
      include: {
        student: { select: { id: true, name: true, email: true, photo: true } },
      },
    });

    const data = enrollments.map((e) => ({
      studentId: e.student.id,
      student: e.student,
      status: e.status,
    }));

    return reply.send({ success: true, data });
  });

  // GET /courses/:courseId/students/:studentId - Student detail in course
  server.get('/courses/:courseId/students/:studentId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { courseId, studentId } = request.params as { courseId: string; studentId: string };

    // Verify teacher access (admin skips check)
    if (request.user.type !== 'admin') {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    if ((await notEnrolled(server, courseId, [studentId], request.user)).length) {
      return reply.status(404).send({ success: false, message: 'Student is not enrolled in this course' });
    }

    const student = await server.prisma.student.findUnique({
      where: { id: studentId },
      select: { id: true, name: true, email: true, photo: true },
    });

    if (!student) {
      return reply.status(404).send({ success: false, message: 'Student not found' });
    }

    // Get lessons with progress
    const lessons = await server.prisma.lesson.findMany({
      where: { courseId, isPublished: true },
      orderBy: { order: 'asc' },
      select: { id: true, titleAz: true, titleRu: true, titleEn: true, order: true },
    });

    const lessonIds = lessons.map((l) => l.id);
    const lessonProgress = await server.prisma.lessonProgress.findMany({
      where: { studentId, lessonId: { in: lessonIds } },
    });
    const lpMap = new Map(lessonProgress.map((p) => [p.lessonId, p]));

    // Group order + whether each lesson is opened for the student's group
    const access = await studentAccess(server.prisma, studentId, courseId);
    const byId = new Map(lessons.map((l) => [l.id, l]));
    const lessonsWithProgress = access.ordered
      .filter((r) => byId.has(r.lessonId))
      .map((r) => ({
        ...byId.get(r.lessonId)!,
        openForGroup: r.open,
        progress: lpMap.get(r.lessonId) || null,
      }));

    // Course progress = completed / lessons opened for the student's group
    const groupProgress = await progressFromAccess(server.prisma, studentId, access);

    // Teacher comments
    const comments = await server.prisma.teacherComment.findMany({
      where: { studentId, courseId, teacherId: id },
      orderBy: { createdAt: 'desc' },
    });

    return reply.send({
      success: true,
      data: {
        student,
        lessons: lessonsWithProgress,
        progress: groupProgress.percentage,
        completedLessons: groupProgress.completed,
        openLessons: groupProgress.open,
        groupId: access.groupId,
        noGroup: access.noGroup,
        comments,
      },
    });
  });

  // POST /courses/:courseId/students/:studentId/comments - Add teacher comment
  server.post('/courses/:courseId/students/:studentId/comments', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const isAdmin = request.user.type === 'admin';
    const { courseId, studentId } = request.params as { courseId: string; studentId: string };
    const { comment, type, lessonId } = request.body as { comment: string; type?: string; lessonId?: string };

    if (!comment) {
      return reply.status(400).send({ success: false, message: 'Comment is required' });
    }

    // Verify teacher access (admin skips check)
    if (!isAdmin) {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    if ((await notEnrolled(server, courseId, [studentId], request.user)).length) {
      return reply.status(404).send({ success: false, message: 'Student is not enrolled in this course' });
    }

    const newComment = await server.prisma.teacherComment.create({
      data: {
        teacherId: isAdmin ? null : id,
        studentId,
        courseId,
        lessonId: lessonId || null,
        comment,
        type: (type as any) || 'PROGRESS',
      },
    });

    return reply.status(201).send({ success: true, data: newComment });
  });

  // ==========================================
  // ATTENDANCE ENDPOINTS
  // ==========================================

  // POST /courses/:courseId/attendance - Bulk upsert attendance for a date
  server.post('/courses/:courseId/attendance', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const isAdmin = request.user.type === 'admin';
    const { courseId } = request.params as { courseId: string };
    const { date, records } = request.body as {
      date: string;
      records: { studentId: string; status: string; note?: string }[];
    };

    if (!date || !records || !Array.isArray(records)) {
      return reply.status(400).send({ success: false, message: 'date and records[] are required' });
    }

    // Verify teacher access (admin skips check)
    if (!isAdmin) {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    const strangers = await notEnrolled(server, courseId, records.map((r) => r.studentId), request.user);
    if (strangers.length) {
      return reply.status(400).send({ success: false, message: 'Some students are not enrolled in this course', data: { studentIds: strangers } });
    }

    const attendanceDate = new Date(date);
    attendanceDate.setHours(0, 0, 0, 0);

    const teacherIdValue = isAdmin ? null : id;

    const results = await Promise.all(
      records.map((r) =>
        server.prisma.attendance.upsert({
          where: {
            studentId_courseId_date: {
              studentId: r.studentId,
              courseId,
              date: attendanceDate,
            },
          },
          update: {
            status: r.status as any,
            note: r.note || null,
            teacherId: teacherIdValue,
          },
          create: {
            studentId: r.studentId,
            courseId,
            teacherId: teacherIdValue,
            date: attendanceDate,
            status: r.status as any,
            note: r.note || null,
          },
        })
      )
    );

    // Award XP for present students + email parents of absent students
    const course = await server.prisma.course.findUnique({
      where: { id: courseId },
      select: { titleEn: true, titleAz: true },
    });
    for (const r of records) {
      if (r.status === 'PRESENT') {
        awardXP(r.studentId, 5, 'attendance_present', courseId).catch(() => {});
      } else if (r.status === 'ABSENT') {
        // Email parent about absence (async)
        const studentWithParents = await server.prisma.student.findUnique({
          where: { id: r.studentId },
          select: {
            name: true,
            parents: {
              select: { parent: { select: { email: true, nameEn: true, nameAz: true, emailNotifications: true } } },
            },
          },
        });
        if (studentWithParents) {
          const dateStr = attendanceDate.toLocaleDateString();
          const courseName = course?.titleEn || course?.titleAz || 'Course';
          for (const sp of studentWithParents.parents) {
            if (sp.parent.emailNotifications) {
              const parentName = sp.parent.nameEn || sp.parent.nameAz;
              const { subject, html } = emailAbsentNotice(parentName, studentWithParents.name, courseName, dateStr);
              sendEmail(sp.parent.email, subject, html).catch(() => {});
            }
          }
        }
      }
    }

    return reply.send({ success: true, data: results, count: results.length });
  });

  // GET /courses/:courseId/attendance - Get attendance records
  server.get('/courses/:courseId/attendance', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { courseId } = request.params as { courseId: string };
    const { date, studentId, from, to } = request.query as { date?: string; studentId?: string; from?: string; to?: string };

    // Verify teacher access (admin skips check)
    if (request.user.type !== 'admin') {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    const where: any = { courseId };
    if (from && to) {
      const fromDate = new Date(from);
      fromDate.setHours(0, 0, 0, 0);
      const toDate = new Date(to);
      toDate.setHours(23, 59, 59, 999);
      where.date = { gte: fromDate, lte: toDate };
    } else if (date) {
      const d = new Date(date);
      d.setHours(0, 0, 0, 0);
      const nextDay = new Date(d);
      nextDay.setDate(nextDay.getDate() + 1);
      where.date = { gte: d, lt: nextDay };
    }
    if (studentId) {
      where.studentId = studentId;
    } else {
      where.student = REAL_STUDENT;
    }
    // Self-paced students have no live lessons and are not the teacher's students
    if (hidesSelfPaced(request.user)) where.student = { ...(where.student || {}), ...notSelfPacedIn(courseId) };

    const data = await server.prisma.attendance.findMany({
      where,
      include: {
        student: { select: { id: true, name: true, email: true, photo: true } },
      },
      orderBy: [{ date: 'desc' }, { student: { name: 'asc' } }],
    });

    return reply.send({ success: true, data });
  });

  // ==========================================
  // GRADES ENDPOINTS
  // ==========================================

  // POST /courses/:courseId/grades - Create a grade
  server.post('/courses/:courseId/grades', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const isAdmin = request.user.type === 'admin';
    const { courseId } = request.params as { courseId: string };
    const body = request.body as {
      studentId: string;
      value: number;
      maxValue?: number;
      type?: string;
      lessonId?: string;
      comment?: string;
    };

    if (!body.studentId || body.value === undefined) {
      return reply.status(400).send({ success: false, message: 'studentId and value are required' });
    }

    const maxVal = body.maxValue || 100;
    if (body.value < 0 || body.value > maxVal) {
      return reply.status(400).send({ success: false, message: `Value must be between 0 and ${maxVal}` });
    }
    if (maxVal <= 0) {
      return reply.status(400).send({ success: false, message: 'maxValue must be greater than 0' });
    }

    // Validate type
    const validTypes = ['ASSIGNMENT', 'QUIZ', 'EXAM', 'PROJECT', 'PARTICIPATION']; // must match enum GradeType
    if (body.type && !validTypes.includes(body.type)) {
      return reply.status(400).send({ success: false, message: `Invalid grade type. Must be one of: ${validTypes.join(', ')}` });
    }

    // Verify teacher access (admin skips check)
    if (!isAdmin) {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    if ((await notEnrolled(server, courseId, [body.studentId], request.user)).length) {
      return reply.status(400).send({ success: false, message: 'Student is not enrolled in this course' });
    }

    const grade = await server.prisma.grade.create({
      data: {
        studentId: body.studentId,
        courseId,
        teacherId: isAdmin ? null : id,
        value: body.value,
        maxValue: body.maxValue || 100,
        type: (body.type as any) || 'ASSIGNMENT',
        lessonId: body.lessonId || null,
        comment: body.comment || null,
      },
      include: {
        student: { select: { id: true, name: true, email: true } },
        lesson: { select: { id: true, titleAz: true, titleRu: true, titleEn: true } },
      },
    });

    return reply.status(201).send({ success: true, data: grade });
  });

  // GET /courses/:courseId/grades - Get all grades for a course
  server.get('/courses/:courseId/grades', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { courseId } = request.params as { courseId: string };
    const { studentId, type } = request.query as { studentId?: string; type?: string };

    // Verify teacher access (admin skips check)
    if (request.user.type !== 'admin') {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    // Manual grades + best quiz attempt per quiz + graded assignments (test students excluded
    // unless a specific student is requested). Derived rows have source QUIZ/ASSIGNMENT.
    const data = await gradeFeed(server.prisma, { courseId, studentId, type, includeStudent: true, hideSelfPaced: hidesSelfPaced(request.user) });

    return reply.send({ success: true, data });
  });

  // PUT /courses/:courseId/grades/:gradeId - Update a grade
  server.put('/courses/:courseId/grades/:gradeId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const isAdmin = request.user.type === 'admin';
    const { courseId, gradeId } = request.params as { courseId: string; gradeId: string };
    const body = request.body as {
      value?: number;
      maxValue?: number;
      type?: string;
      comment?: string;
    };

    // Verify teacher access (admin skips check)
    if (!isAdmin) {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    // Verify grade exists and belongs to this course
    const existing = await server.prisma.grade.findUnique({ where: { id: gradeId } });
    if (!existing || existing.courseId !== courseId) {
      return reply.status(404).send({ success: false, message: 'Grade not found' });
    }
    // Admin can edit any grade; teachers can only edit their own
    if (!isAdmin && existing.teacherId !== id) {
      return reply.status(403).send({ success: false, message: 'You can only update your own grades' });
    }

    const updateData: any = {};
    if (body.value !== undefined) updateData.value = body.value;
    if (body.maxValue !== undefined) updateData.maxValue = body.maxValue;
    if (body.type) updateData.type = body.type;
    if (body.comment !== undefined) updateData.comment = body.comment;

    const grade = await server.prisma.grade.update({
      where: { id: gradeId },
      data: updateData,
      include: {
        student: { select: { id: true, name: true, email: true } },
        lesson: { select: { id: true, titleAz: true, titleRu: true, titleEn: true } },
      },
    });

    return reply.send({ success: true, data: grade });
  });

  // GET /reviews - Get teacher's reviews about students (teacher auth)
  server.get('/reviews', { preHandler: [teacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const {
      page = '1',
      limit = '10',
      status,
    } = request.query as {
      page?: string;
      limit?: string;
      status?: string;
    };

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(50, Math.max(1, parseInt(limit, 10) || 10));
    const skip = (pageNum - 1) * limitNum;

    const where: any = {
      teacherAuthorId: id,
      type: 'TEACHER_ABOUT_STUDENT',
    };

    if (status) {
      where.status = status;
    }

    const [data, total] = await Promise.all([
      server.prisma.review.findMany({
        where,
        include: {
          aboutStudent: {
            select: { id: true, name: true, email: true, photo: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limitNum,
      }),
      server.prisma.review.count({ where }),
    ]);

    return reply.send({
      success: true,
      data,
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum),
    });
  });

  // GET /courses/:courseId/stats - Per-student grades and attendance stats for a course
  server.get('/courses/:courseId/stats', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { courseId } = request.params as { courseId: string };

    // Verify teacher has access to this course (admin skips check)
    if (request.user.type !== 'admin') {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    // Get enrolled students (teachers: without self-paced students)
    const enrollments = await server.prisma.studentCourse.findMany({
      where: { courseId, student: REAL_STUDENT, ...staffEnrollmentWhere(request.user) },
      include: {
        student: { select: { id: true, name: true } },
      },
    });

    const studentIds = enrollments.map((e) => e.student.id);

    // Fetch all grades and attendance for this course
    const [grades, attendanceRecords] = await Promise.all([
      server.prisma.grade.findMany({
        where: { courseId, studentId: { in: studentIds } },
        select: { studentId: true, value: true, maxValue: true },
      }),
      server.prisma.attendance.findMany({
        where: { courseId, studentId: { in: studentIds } },
        select: { studentId: true, status: true },
      }),
    ]);

    // Group grades by student
    const gradesByStudent = new Map<string, { sum: number; count: number }>();
    for (const g of grades) {
      const entry = gradesByStudent.get(g.studentId) || { sum: 0, count: 0 };
      entry.sum += (g.value / g.maxValue) * 100;
      entry.count += 1;
      gradesByStudent.set(g.studentId, entry);
    }

    // Group attendance by student
    const attendanceByStudent = new Map<string, { present: number; total: number }>();
    for (const a of attendanceRecords) {
      const entry = attendanceByStudent.get(a.studentId) || { present: 0, total: 0 };
      entry.total += 1;
      if (a.status === 'PRESENT' || a.status === 'LATE') entry.present += 1;
      attendanceByStudent.set(a.studentId, entry);
    }

    const students = enrollments.map((e) => {
      const gradeData = gradesByStudent.get(e.student.id);
      const attData = attendanceByStudent.get(e.student.id);
      return {
        studentId: e.student.id,
        name: e.student.name,
        avgGrade: gradeData ? Math.round(gradeData.sum / gradeData.count) : null,
        gradeCount: gradeData?.count || 0,
        attendanceRate: attData && attData.total > 0 ? Math.round((attData.present / attData.total) * 100) : null,
        attendanceTotal: attData?.total || 0,
      };
    });

    return reply.send({ success: true, data: { students } });
  });

  // POST /reviews - Write review about student (teacher auth) - goes to PENDING
  server.post('/reviews', { preHandler: [teacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const body = request.body as {
      aboutStudentId: string;
      text: string;
      rating?: number;
    };

    if (!body.aboutStudentId || !body.text) {
      return reply.status(400).send({
        success: false,
        message: 'aboutStudentId and text are required',
      });
    }

    // Validate student exists
    const student = await server.prisma.student.findUnique({
      where: { id: body.aboutStudentId },
    });
    if (!student) {
      return reply.status(400).send({ success: false, message: 'Invalid student ID' });
    }

    // Verify the teacher teaches a course that the student is enrolled in
    const teacherCourses = await server.prisma.teacherCourse.findMany({
      where: { teacherId: id },
      select: { courseId: true },
    });
    const teacherCourseIds = teacherCourses.map((tc) => tc.courseId);

    const studentCourse = await server.prisma.studentCourse.findFirst({
      where: {
        studentId: body.aboutStudentId,
        courseId: { in: teacherCourseIds },
        AND: [NOT_SELF_PACED_ENROLLMENT],
      },
    });

    if (!studentCourse) {
      return reply.status(403).send({
        success: false,
        message: 'You can only review students enrolled in your courses',
      });
    }

    const review = await server.prisma.review.create({
      data: {
        type: 'TEACHER_ABOUT_STUDENT',
        text: body.text,
        rating: body.rating ?? 5,
        teacherAuthorId: id,
        aboutStudentId: body.aboutStudentId,
        status: 'PENDING',
        isPublic: false,
      },
      include: {
        aboutStudent: {
          select: { id: true, name: true },
        },
      },
    });

    return reply.status(201).send({ success: true, data: review });
  });

  // ==========================================
  // LESSON MANAGEMENT ENDPOINTS
  // ==========================================

  // GET /courses/:courseId/lessons - Get all lessons for a course (teacher/admin can see all, including unpublished)
  server.get('/courses/:courseId/lessons', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { courseId } = request.params as { courseId: string };

    // Verify teacher access (admin skips check)
    if (request.user.type !== 'admin') {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    const lessons = await server.prisma.lesson.findMany({
      where: { courseId },
      include: {
        materials: {
          orderBy: { order: 'asc' },
        },
      },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    });
    // Lesson numbers ("2.1") as the student sees them
    const numbers = await lessonNumbers(server.prisma, courseId);

    return reply.send({ success: true, data: lessons.map((l) => ({ ...l, number: numbers.get(l.id) ?? null })) });
  });

  // POST /courses/:courseId/lessons - Create a lesson
  server.post('/courses/:courseId/lessons', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { courseId } = request.params as { courseId: string };
    const body = request.body as {
      titleAz: string;
      titleRu: string;
      titleEn: string;
      descAz?: string;
      descRu?: string;
      descEn?: string;
      order?: number;
      isPublished?: boolean;
      teacherGuide?: string | null;
    };

    if (!body.titleAz || !body.titleRu || !body.titleEn) {
      return reply.status(400).send({ success: false, message: 'titleAz, titleRu, and titleEn are required' });
    }

    // Verify teacher access (admin skips check)
    if (request.user.type !== 'admin') {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    // Auto-set order to max+1 if not provided
    let order = body.order;
    if (order === undefined) {
      const maxOrder = await server.prisma.lesson.findFirst({
        where: { courseId },
        orderBy: { order: 'desc' },
        select: { order: true },
      });
      order = (maxOrder?.order ?? -1) + 1;
    }

    const lesson = await server.prisma.lesson.create({
      data: {
        courseId,
        titleAz: body.titleAz,
        titleRu: body.titleRu,
        titleEn: body.titleEn,
        descAz: body.descAz,
        descRu: body.descRu,
        descEn: body.descEn,
        order,
        isPublished: body.isPublished ?? false,
        teacherGuide: body.teacherGuide ?? null,
      },
      include: {
        materials: true,
      },
    });

    return reply.status(201).send({ success: true, data: lesson });
  });

  // PUT /courses/:courseId/lessons/:lessonId - Update a lesson
  server.put('/courses/:courseId/lessons/:lessonId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { courseId, lessonId } = request.params as { courseId: string; lessonId: string };
    const body = request.body as {
      titleAz?: string;
      titleRu?: string;
      titleEn?: string;
      descAz?: string;
      descRu?: string;
      descEn?: string;
      order?: number;
      isPublished?: boolean;
      teacherGuide?: string | null;
    };

    // Verify teacher access (admin skips check)
    if (request.user.type !== 'admin') {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    // Verify lesson exists and belongs to this course
    const existing = await server.prisma.lesson.findUnique({ where: { id: lessonId } });
    if (!existing || existing.courseId !== courseId) {
      return reply.status(404).send({ success: false, message: 'Lesson not found in this course' });
    }

    const lesson = await server.prisma.lesson.update({
      where: { id: lessonId },
      data: body,
      include: {
        materials: {
          orderBy: { order: 'asc' },
        },
      },
    });

    return reply.send({ success: true, data: lesson });
  });

  // DELETE /courses/:courseId/lessons/:lessonId - Delete a lesson
  server.delete('/courses/:courseId/lessons/:lessonId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { courseId, lessonId } = request.params as { courseId: string; lessonId: string };

    // Verify teacher access (admin skips check)
    if (request.user.type !== 'admin') {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    // Verify lesson exists and belongs to this course
    const existing = await server.prisma.lesson.findUnique({ where: { id: lessonId } });
    if (!existing || existing.courseId !== courseId) {
      return reply.status(404).send({ success: false, message: 'Lesson not found in this course' });
    }

    await server.prisma.lesson.delete({ where: { id: lessonId } });
    return reply.send({ success: true, message: 'Lesson deleted' });
  });

  // POST /courses/:courseId/lessons/:lessonId/materials - Add material to a lesson
  server.post('/courses/:courseId/lessons/:lessonId/materials', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { courseId, lessonId } = request.params as { courseId: string; lessonId: string };
    const body = request.body as {
      title: string;
      type: string;
      url: string;
      order?: number;
    };

    if (!body.title || !body.type || !body.url) {
      return reply.status(400).send({ success: false, message: 'title, type, and url are required' });
    }

    // Validate type
    const validTypes = ['SLIDES', 'DOCUMENT', 'VIDEO', 'SPREADSHEET', 'LINK', 'FILE'];
    if (!validTypes.includes(body.type)) {
      return reply.status(400).send({ success: false, message: `Invalid type. Must be one of: ${validTypes.join(', ')}` });
    }

    // Verify teacher access (admin skips check)
    if (request.user.type !== 'admin') {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    // Verify lesson exists and belongs to this course
    const lesson = await server.prisma.lesson.findUnique({ where: { id: lessonId } });
    if (!lesson || lesson.courseId !== courseId) {
      return reply.status(404).send({ success: false, message: 'Lesson not found in this course' });
    }

    // Auto-set order to max+1 if not provided
    let order = body.order;
    if (order === undefined) {
      const maxOrder = await server.prisma.lessonMaterial.findFirst({
        where: { lessonId },
        orderBy: { order: 'desc' },
        select: { order: true },
      });
      order = (maxOrder?.order ?? -1) + 1;
    }

    const material = await server.prisma.lessonMaterial.create({
      data: {
        lessonId,
        title: body.title,
        type: body.type as MaterialType,
        url: body.url,
        order,
      },
    });

    return reply.status(201).send({ success: true, data: material });
  });

  // PUT /courses/:courseId/materials/:materialId - Update a material
  server.put('/courses/:courseId/materials/:materialId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { courseId, materialId } = request.params as { courseId: string; materialId: string };
    const body = request.body as {
      title?: string;
      type?: string;
      url?: string;
      order?: number;
    };

    // Verify teacher access (admin skips check)
    if (request.user.type !== 'admin') {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    // Find material and verify its lesson belongs to this course
    const existing = await server.prisma.lessonMaterial.findUnique({
      where: { id: materialId },
      include: { lesson: { select: { courseId: true } } },
    });
    if (!existing || existing.lesson.courseId !== courseId) {
      return reply.status(404).send({ success: false, message: 'Material not found in this course' });
    }

    // Validate type if provided
    const validTypes = ['SLIDES', 'DOCUMENT', 'VIDEO', 'SPREADSHEET', 'LINK', 'FILE'];
    if (body.type && !validTypes.includes(body.type)) {
      return reply.status(400).send({ success: false, message: `Invalid type. Must be one of: ${validTypes.join(', ')}` });
    }

    const material = await server.prisma.lessonMaterial.update({
      where: { id: materialId },
      data: {
        title: body.title,
        type: body.type ? (body.type as MaterialType) : undefined,
        url: body.url,
        order: body.order,
      },
    });

    return reply.send({ success: true, data: material });
  });

  // DELETE /courses/:courseId/materials/:materialId - Delete a material
  server.delete('/courses/:courseId/materials/:materialId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { courseId, materialId } = request.params as { courseId: string; materialId: string };

    // Verify teacher access (admin skips check)
    if (request.user.type !== 'admin') {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    // Find material and verify its lesson belongs to this course
    const existing = await server.prisma.lessonMaterial.findUnique({
      where: { id: materialId },
      include: { lesson: { select: { courseId: true } } },
    });
    if (!existing || existing.lesson.courseId !== courseId) {
      return reply.status(404).send({ success: false, message: 'Material not found in this course' });
    }

    await server.prisma.lessonMaterial.delete({ where: { id: materialId } });
    return reply.send({ success: true, message: 'Material deleted' });
  });
}
