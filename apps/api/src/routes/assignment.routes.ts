import { FastifyInstance } from 'fastify';
import { adminAuth, teacherAuth, studentAuth, adminOrTeacherAuth, anyAuth } from '../middleware/auth.middleware.js';
import { awardXP } from '../utils/gamification.js';
const SOLO_NOTE_MAX = 20_000;
import { logServerEvent } from '../utils/events.js';
import { notify } from '../utils/notify.js';
import { isStudentUploadUrl, parsePrivateFileUrl, studentFolderKey } from '../utils/file-storage.js';
import { recordStudySafe } from '../utils/habit.js';
import { studentAccess, assignmentOpen, lessonNumbers, LOCKED_MESSAGE, REAL_STUDENT, StudentAccess } from '../utils/lesson-access.js';
import { sendEmail, emailNewAssignment } from '../utils/email.js';
import { studentDeadline, effectiveDueDate } from '../utils/deadlines.js';
import { advanceSelfPaced, hidesSelfPaced, isSelfPacedEnrollment, staffStudentWhere } from '../utils/self-paced.js';
import { notifySubmissionGraded } from '../utils/grade-notify.js';
import { kickAiGrading } from '../services/ai-grading.js';


/** A lesson may only be linked if it belongs to the same course. Returns an error message or null. */
async function checkLesson(server: FastifyInstance, courseId: string, lessonId: string | null | undefined) {
  if (!lessonId) return null;
  const lesson = await server.prisma.lesson.findFirst({ where: { id: lessonId, courseId }, select: { id: true } });
  return lesson ? null : 'Lesson not found in this course';
}

/**
 * Sorts assignments in lesson order: by the lesson's index in `pos` (the student's group order, or the
 * course order for staff), then required before optional («Доп.»), then by creation inside a lesson.
 * Assignments without a lesson (course-level projects) go after all lesson assignments.
 */
function byLessonOrder<T extends { lessonId: string | null; createdAt: Date; isOptional?: boolean }>(items: T[], pos: Map<string, number>): T[] {
  const key = (a: T) => (a.lessonId && pos.has(a.lessonId) ? pos.get(a.lessonId)! : Number.MAX_SAFE_INTEGER);
  return [...items].sort((a, b) => key(a) - key(b) || Number(!!a.isOptional) - Number(!!b.isOptional)
    || a.createdAt.getTime() - b.createdAt.getTime());
}

/** lessonId -> 0-based index in the student's group order. */
const groupPositions = (access: StudentAccess) => new Map(access.ordered.map((r, i) => [r.lessonId, i]));

/** Course order of lessons (teacher side): lessonId -> 0-based index. */
async function coursePositions(server: FastifyInstance, courseId: string) {
  const lessons = await server.prisma.lesson.findMany({
    where: { courseId }, orderBy: [{ order: 'asc' }, { createdAt: 'asc' }], select: { id: true },
  });
  return new Map(lessons.map((l, i) => [l.id, i]));
}

/** A submitted link must be an absolute http(s) URL. */
function validUrl(v: string | undefined | null) {
  if (!v) return true;
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Submission statuses that wait for the teacher. */
const AWAITING_GRADE = ['SUBMITTED', 'LATE'];

/**
 * Student-facing shape: single submission, lesson number, and the effective deadline for the student's group
 * as `dueDate` (assignment.dueDate ?? the group's lesson deadline; see utils/deadlines.ts) + overdue flag.
 */
function forStudent<T extends { dueDate: Date | null; lessonId: string | null; soloNote?: string | null; submissions: Array<{ status: string }> }>(
  a: T, numbers: Map<string, string>, access: StudentAccess,
) {
  const { submissions, soloNote, ...rest } = a;
  const submission: T['submissions'][number] | null = submissions[0] || null;
  return {
    ...rest,
    // «Если вы учитесь самостоятельно»: only for students of self-paced groups
    soloNote: access.selfPaced ? soloNote ?? null : null,
    selfPaced: !!access.selfPaced,
    ...studentDeadline(a, access, submission?.status),
    submission,
    lessonNumber: a.lessonId ? numbers.get(a.lessonId) ?? null : null,
  };
}

export async function assignmentRoutes(server: FastifyInstance) {
  // ==========================================
  // TEACHER/ADMIN ENDPOINTS
  // ==========================================

  // GET /courses/:courseId — Get assignments for a course (teacher/admin)
  server.get('/courses/:courseId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { courseId } = request.params as { courseId: string };

    // Verify teacher access (admin skips)
    if (request.user.type !== 'admin') {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    const [assignments, pos, numbers, counts] = await Promise.all([
      server.prisma.assignment.findMany({
        where: { courseId },
        include: {
          teacher: { select: { id: true, nameAz: true, nameRu: true, nameEn: true } },
          lesson: { select: { id: true, titleAz: true, titleRu: true, titleEn: true, order: true } },
          _count: { select: { submissions: { where: { student: staffStudentWhere(request.user, courseId) } } } },
        },
      }),
      coursePositions(server, courseId),
      lessonNumbers(server.prisma, courseId),
      server.prisma.assignmentSubmission.groupBy({
        by: ['assignmentId', 'status'],
        where: { assignment: { courseId }, student: staffStudentWhere(request.user, courseId) },
        _count: { _all: true },
      }),
    ]);

    // Submission stats per assignment (one query instead of two per assignment)
    const stat = (assignmentId: string, statuses: string[]) => counts
      .filter((c) => c.assignmentId === assignmentId && statuses.includes(c.status))
      .reduce((n, c) => n + c._count._all, 0);

    // Lesson order of the course, then creation; assignments without a lesson at the end
    const data = byLessonOrder(assignments, pos).map((a) => ({
      ...a,
      lessonNumber: a.lessonId ? numbers.get(a.lessonId) ?? null : null,
      stats: {
        submitted: stat(a.id, ['SUBMITTED', 'LATE', 'GRADED', 'RETURNED']),
        graded: stat(a.id, ['GRADED']),
        toGrade: stat(a.id, AWAITING_GRADE),
      },
    }));

    return reply.send({ success: true, data });
  });

  // POST /courses/:courseId — Create assignment (teacher/admin)
  server.post('/courses/:courseId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const isAdmin = request.user.type === 'admin';
    const { courseId } = request.params as { courseId: string };
    const body = request.body as {
      title: string;
      description?: string;
      lessonId?: string | null;
      dueDate?: string;
      maxScore?: number;
      isOptional?: boolean;
      soloNote?: string | null;
    };

    if (!body.title) {
      return reply.status(400).send({ success: false, message: 'Title is required' });
    }
    const lessonError = await checkLesson(server, courseId, body.lessonId);
    if (lessonError) return reply.status(400).send({ success: false, message: lessonError });
    if (body.soloNote != null && (typeof body.soloNote !== 'string' || body.soloNote.length > SOLO_NOTE_MAX)) {
      return reply.status(400).send({ success: false, message: `soloNote must be a string up to ${SOLO_NOTE_MAX} chars` });
    }

    // Verify teacher access (admin skips)
    if (!isAdmin) {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    // Verify course exists
    const course = await server.prisma.course.findUnique({ where: { id: courseId } });
    if (!course) {
      return reply.status(404).send({ success: false, message: 'Course not found' });
    }

    const assignment = await server.prisma.assignment.create({
      data: {
        courseId,
        lessonId: body.lessonId || null,
        teacherId: isAdmin ? null : id,
        title: body.title,
        description: body.description || null,
        dueDate: body.dueDate ? new Date(body.dueDate) : null,
        maxScore: body.maxScore || 100,
        isOptional: body.isOptional === true,
        soloNote: body.soloNote?.trim() || null,
      },
      include: {
        teacher: { select: { id: true, nameAz: true, nameRu: true, nameEn: true } },
        lesson: { select: { id: true, titleAz: true, titleRu: true, titleEn: true, order: true } },
      },
    });

    // Notify enrolled students who can already see it (an assignment of a lesson that is not opened for
    // the student's group stays hidden until then, so its title must not leak through a notification)
    const activeEnrollments = await server.prisma.studentCourse.findMany({
      where: { courseId, status: 'ACTIVE' },
      select: { studentId: true },
    });
    const enrollments: typeof activeEnrollments = [];
    for (const e of activeEnrollments) {
      if (!assignment.lessonId || assignmentOpen(assignment, await studentAccess(server.prisma, e.studentId, courseId))) {
        enrollments.push(e);
      }
    }

    if (enrollments.length > 0) {
      await notify(server.prisma, {
        recipients: enrollments.map((e) => ({ userId: e.studentId, userType: 'student' })),
        type: 'NEW_ASSIGNMENT',
        title: 'New Assignment',
        message: `New assignment "${body.title}" has been posted${body.dueDate ? ` (due: ${new Date(body.dueDate).toLocaleDateString()})` : ''}`,
        link: `/lms/student/courses/${courseId}/assignments?assignment=${assignment.id}`,
        push: { key: 'NEW_ASSIGNMENT', params: { title: body.title } },
      });

      // Send email to enrolled students (async, don't block)
      const students = await server.prisma.student.findMany({
        where: { id: { in: enrollments.map(e => e.studentId) }, emailNotifications: true },
        select: { name: true, email: true },
      });
      const dueDateStr = body.dueDate ? new Date(body.dueDate).toLocaleDateString() : undefined;
      for (const s of students) {
        const { subject, html } = emailNewAssignment(s.name, body.title, course.titleEn || course.titleAz, dueDateStr);
        sendEmail(s.email, subject, html).catch(() => {});
      }
    }

    return reply.status(201).send({ success: true, data: assignment });
  });

  // GET /courses/:courseId/:assignmentId — Get single assignment with submissions (teacher/admin)
  server.get('/courses/:courseId/:assignmentId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { courseId, assignmentId } = request.params as { courseId: string; assignmentId: string };

    // Verify teacher access (admin skips)
    if (request.user.type !== 'admin') {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    const assignment = await server.prisma.assignment.findFirst({
      where: { id: assignmentId, courseId },
      include: {
        teacher: { select: { id: true, nameAz: true, nameRu: true, nameEn: true } },
        lesson: { select: { id: true, titleAz: true, titleRu: true, titleEn: true, order: true } },
        submissions: {
          // teachers: without students of self-paced groups (graded by AI, reviewed by admins)
          where: { student: staffStudentWhere(request.user, courseId) },
          include: {
            student: { select: { id: true, name: true, email: true, photo: true } },
          },
          orderBy: [{ submittedAt: { sort: 'desc', nulls: 'last' } }, { updatedAt: 'desc' }],
        },
      },
    });

    if (!assignment) {
      return reply.status(404).send({ success: false, message: 'Assignment not found' });
    }

    // Waiting for a grade first, then returned for revision, then graded
    const rank = (st: string) => (AWAITING_GRADE.includes(st) ? 0 : st === 'RETURNED' ? 1 : st === 'GRADED' ? 2 : 3);
    const submissions = [...assignment.submissions].sort((a, b) => rank(a.status) - rank(b.status));
    const numbers = assignment.lessonId ? await lessonNumbers(server.prisma, courseId) : new Map<string, string>();

    return reply.send({
      success: true,
      data: { ...assignment, submissions, lessonNumber: assignment.lessonId ? numbers.get(assignment.lessonId) ?? null : null },
    });
  });

  // PUT /courses/:courseId/:assignmentId — Update assignment (teacher/admin)
  server.put('/courses/:courseId/:assignmentId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const isAdmin = request.user.type === 'admin';
    const { courseId, assignmentId } = request.params as { courseId: string; assignmentId: string };
    const body = request.body as {
      title?: string;
      description?: string;
      lessonId?: string | null;
      dueDate?: string | null;
      maxScore?: number;
      isActive?: boolean;
      isOptional?: boolean;
      soloNote?: string | null;
    };

    // Verify teacher access (admin skips)
    if (!isAdmin) {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    const existing = await server.prisma.assignment.findFirst({ where: { id: assignmentId, courseId } });
    if (!existing) {
      return reply.status(404).send({ success: false, message: 'Assignment not found' });
    }

    // Teachers can only edit their own assignments
    if (!isAdmin && existing.teacherId !== id) {
      return reply.status(403).send({ success: false, message: 'You can only edit your own assignments' });
    }

    const updateData: any = {};
    if (body.title !== undefined) updateData.title = body.title;
    if (body.lessonId !== undefined) {
      const lessonError = await checkLesson(server, courseId, body.lessonId);
      if (lessonError) return reply.status(400).send({ success: false, message: lessonError });
      updateData.lessonId = body.lessonId || null;
    }
    if (body.description !== undefined) updateData.description = body.description;
    if (body.dueDate !== undefined) updateData.dueDate = body.dueDate ? new Date(body.dueDate) : null;
    if (body.maxScore !== undefined) updateData.maxScore = body.maxScore;
    if (body.isActive !== undefined) updateData.isActive = body.isActive;
    if (typeof body.isOptional === 'boolean') updateData.isOptional = body.isOptional;
    if (body.soloNote !== undefined) {
      if (body.soloNote !== null && (typeof body.soloNote !== 'string' || body.soloNote.length > SOLO_NOTE_MAX)) {
        return reply.status(400).send({ success: false, message: `soloNote must be a string up to ${SOLO_NOTE_MAX} chars` });
      }
      updateData.soloNote = body.soloNote?.trim() || null;
    }

    const assignment = await server.prisma.assignment.update({
      where: { id: assignmentId },
      data: updateData,
      include: {
        teacher: { select: { id: true, nameAz: true, nameRu: true, nameEn: true } },
        lesson: { select: { id: true, titleAz: true, titleRu: true, titleEn: true, order: true } },
      },
    });

    return reply.send({ success: true, data: assignment });
  });

  // DELETE /courses/:courseId/:assignmentId — Delete assignment (teacher/admin)
  server.delete('/courses/:courseId/:assignmentId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const isAdmin = request.user.type === 'admin';
    const { courseId, assignmentId } = request.params as { courseId: string; assignmentId: string };

    // Verify teacher access (admin skips)
    if (!isAdmin) {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    const existing = await server.prisma.assignment.findFirst({ where: { id: assignmentId, courseId } });
    if (!existing) {
      return reply.status(404).send({ success: false, message: 'Assignment not found' });
    }

    if (!isAdmin && existing.teacherId !== id) {
      return reply.status(403).send({ success: false, message: 'You can only delete your own assignments' });
    }

    await server.prisma.assignment.delete({ where: { id: assignmentId } });
    return reply.send({ success: true, message: 'Assignment deleted' });
  });

  // ==========================================
  // GRADE SUBMISSION (teacher/admin)
  // ==========================================

  // PUT /submissions/:submissionId/grade — Grade a submission
  server.put('/submissions/:submissionId/grade', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const isAdmin = request.user.type === 'admin';
    const { submissionId } = request.params as { submissionId: string };
    const body = request.body as {
      grade: number;
      feedback?: string;
      status?: string;
    };

    if (body.status && !['GRADED', 'RETURNED'].includes(body.status)) {
      return reply.status(400).send({ success: false, message: 'Invalid status' });
    }
    // RETURNED = sent back for revision: no grade, the student can submit a new version
    const returned = body.status === 'RETURNED';
    if (!returned && (typeof body.grade !== 'number' || Number.isNaN(body.grade))) {
      return reply.status(400).send({ success: false, message: 'Grade is required' });
    }
    if (returned && !body.feedback?.trim()) {
      return reply.status(400).send({ success: false, message: 'Feedback is required to return a submission' });
    }

    const submission = await server.prisma.assignmentSubmission.findUnique({
      where: { id: submissionId },
      include: {
        assignment: { select: { id: true, courseId: true, teacherId: true, title: true, maxScore: true } },
      },
    });

    if (!submission) {
      return reply.status(404).send({ success: false, message: 'Submission not found' });
    }

    // Verify teacher access
    if (!isAdmin) {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId: submission.assignment.courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
      // Self-paced students are not the teacher's (AI grades them, admins override)
      if (hidesSelfPaced(request.user) && await isSelfPacedEnrollment(server.prisma, submission.studentId, submission.assignment.courseId)) {
        return reply.status(404).send({ success: false, message: 'Submission not found' });
      }
    }

    if (!returned && (body.grade < 0 || body.grade > submission.assignment.maxScore)) {
      return reply.status(400).send({ success: false, message: `Grade must be between 0 and ${submission.assignment.maxScore}` });
    }

    const updated = await server.prisma.assignmentSubmission.update({
      where: { id: submissionId },
      data: {
        grade: returned ? null : body.grade,
        feedback: body.feedback || null,
        status: returned ? 'RETURNED' : 'GRADED',
        gradedAt: returned ? null : new Date(),
        // a person graded it (an admin override of an AI grade keeps aiGradeMeta as history)
        gradedByAi: false,
        gradedByType: request.user.type,
        gradedById: id,
      },
      include: {
        student: { select: { id: true, name: true, email: true } },
        assignment: { select: { id: true, title: true, courseId: true } },
      },
    });

    await notifySubmissionGraded(server.prisma, {
      studentId: updated.studentId,
      studentName: updated.student.name,
      assignment: { ...updated.assignment, maxScore: submission.assignment.maxScore },
      grade: returned ? null : body.grade,
      feedback: body.feedback || null,
      returned,
    });

    return reply.send({ success: true, data: updated });
  });

  // ==========================================
  // STUDENT ENDPOINTS
  // ==========================================

  // GET /student/my — Assignments of the student's enrolled courses, grouped by course, in lesson order
  server.get('/student/my', { preHandler: [studentAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { status, courseId } = request.query as { status?: string; courseId?: string };

    // Enrolled courses (a courseId filter can only narrow them down)
    const enrollments = await server.prisma.studentCourse.findMany({
      where: { studentId: id, status: 'ACTIVE', ...(courseId ? { courseId } : {}) },
      select: { courseId: true, startDate: true, course: { select: { titleAz: true } } },
    });
    if (enrollments.length === 0) {
      return reply.send({ success: true, data: [] });
    }
    // Course order: enrollment start, then title
    enrollments.sort((x, y) => (x.startDate?.getTime() ?? 0) - (y.startDate?.getTime() ?? 0)
      || x.course.titleAz.localeCompare(y.course.titleAz));
    const courseIds = enrollments.map((e) => e.courseId);

    const assignments = await server.prisma.assignment.findMany({
      where: { courseId: { in: courseIds }, isActive: true },
      include: {
        course: { select: { id: true, titleAz: true, titleRu: true, titleEn: true } },
        teacher: { select: { id: true, nameAz: true, nameRu: true, nameEn: true } },
        lesson: { select: { id: true, titleAz: true, titleRu: true, titleEn: true, order: true } },
        submissions: {
          where: { studentId: id },
          select: { id: true, status: true, grade: true, feedback: true, submittedAt: true, gradedAt: true, gradedByAi: true },
        },
      },
    });

    // Per course: hide assignments of lessons not opened for the student's group, sort by the group's lesson order
    const data: Array<ReturnType<typeof forStudent<(typeof assignments)[number]>>> = [];
    for (const cid of courseIds) {
      const own = assignments.filter((a) => a.courseId === cid);
      if (!own.length) continue;
      const [access, numbers] = await Promise.all([studentAccess(server.prisma, id, cid), lessonNumbers(server.prisma, cid)]);
      const visible = own.filter((a) => assignmentOpen(a, access));
      for (const a of byLessonOrder(visible, groupPositions(access))) data.push(forStudent(a, numbers, access));
    }

    // Optional status filter (pending = needs the student's work: not submitted or returned for revision;
    // optional «Доп.» assignments are never pending / overdue)
    const st = (d: (typeof data)[number]) => d.submission?.status || 'NOT_SUBMITTED';
    const filtered = status === 'pending' ? data.filter((d) => !d.isOptional && ['NOT_SUBMITTED', 'RETURNED'].includes(st(d)))
      : status === 'submitted' ? data.filter((d) => AWAITING_GRADE.includes(st(d)))
      : status === 'graded' ? data.filter((d) => st(d) === 'GRADED')
      : status === 'overdue' ? data.filter((d) => d.isOverdue)
      : data;

    return reply.send({ success: true, data: filtered });
  });

  // GET /student/courses/:courseId — Assignments of one course (student), in the group's lesson order
  server.get('/student/courses/:courseId', { preHandler: [studentAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { courseId } = request.params as { courseId: string };

    // Verify enrollment
    const enrollment = await server.prisma.studentCourse.findUnique({
      where: { studentId_courseId: { studentId: id, courseId } },
    });
    if (!enrollment) {
      return reply.status(403).send({ success: false, message: 'Not enrolled in this course' });
    }

    const [assignments, access, numbers] = await Promise.all([
      server.prisma.assignment.findMany({
        where: { courseId, isActive: true },
        include: {
          teacher: { select: { id: true, nameAz: true, nameRu: true, nameEn: true } },
          lesson: { select: { id: true, titleAz: true, titleRu: true, titleEn: true, order: true } },
          submissions: {
            where: { studentId: id },
            select: { id: true, status: true, grade: true, feedback: true, fileUrl: true, linkUrl: true, text: true, submittedAt: true, gradedAt: true, gradedByAi: true },
          },
        },
      }),
      studentAccess(server.prisma, id, courseId),
      lessonNumbers(server.prisma, courseId),
    ]);

    const visible = assignments.filter((a) => assignmentOpen(a, access));
    const data = byLessonOrder(visible, groupPositions(access)).map((a) => forStudent(a, numbers, access));

    return reply.send({ success: true, data });
  });

  // POST /student/courses/:courseId/:assignmentId/submit — Submit assignment
  server.post('/student/courses/:courseId/:assignmentId/submit', { preHandler: [studentAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { courseId, assignmentId } = request.params as { courseId: string; assignmentId: string };
    const body = (request.body || {}) as {
      fileUrl?: string | null;
      linkUrl?: string;
      text?: string;
    };

    // fileUrl omitted → keep the previously submitted file (a private upload can't be re-sent by the
    // client); fileUrl: null or "" → remove it.
    const keepFile = body.fileUrl === undefined;
    const fileUrl = typeof body.fileUrl === 'string' ? body.fileUrl.trim() || null : null;
    const linkUrl = body.linkUrl?.trim() || null;
    const text = body.text?.trim() ? body.text : null;
    if (!validUrl(fileUrl) || !validUrl(linkUrl)) {
      return reply.status(400).send({ success: false, code: 'INVALID_URL', message: 'Links must start with http:// or https://' });
    }
    // A file from POST /api/student/uploads must be the submitter's own upload (other links stay allowed)
    if (fileUrl && isStudentUploadUrl(fileUrl) && parsePrivateFileUrl(fileUrl)?.folderKey !== studentFolderKey(id)) {
      return reply.status(400).send({ success: false, code: 'FILE_NOT_OWNED', message: 'This file was not uploaded by you' });
    }

    // Verify enrollment
    const enrollment = await server.prisma.studentCourse.findUnique({
      where: { studentId_courseId: { studentId: id, courseId } },
    });
    if (!enrollment) {
      return reply.status(403).send({ success: false, message: 'Not enrolled in this course' });
    }

    // Verify assignment exists and is active
    const assignment = await server.prisma.assignment.findFirst({
      where: { id: assignmentId, courseId, isActive: true },
    });
    if (!assignment) {
      return reply.status(404).send({ success: false, message: 'Assignment not found or inactive' });
    }
    const access = await studentAccess(server.prisma, id, courseId);
    if (!assignmentOpen(assignment, access)) {
      return reply.status(403).send({ success: false, locked: true, message: LOCKED_MESSAGE });
    }

    // A graded work is final; the teacher returns it for revision to allow a new version
    const existingSub = await server.prisma.assignmentSubmission.findUnique({
      where: { assignmentId_studentId: { assignmentId, studentId: id } },
      select: { status: true, fileUrl: true },
    });
    if (existingSub?.status === 'GRADED') {
      return reply.status(409).send({ success: false, code: 'ALREADY_GRADED', message: 'This assignment has already been graded' });
    }
    const effectiveFile = keepFile ? existingSub?.fileUrl ?? null : fileUrl;
    if (!effectiveFile && !linkUrl && !text) {
      return reply.status(400).send({ success: false, code: 'EMPTY', message: 'At least one of fileUrl, linkUrl, or text is required' });
    }

    // Late = after the effective deadline (the assignment's own or the group's lesson deadline)
    const due = effectiveDueDate(assignment, access);
    const isLate = !!due && new Date() > due;
    const submissionStatus = isLate ? 'LATE' : 'SUBMITTED';

    const submission = await server.prisma.assignmentSubmission.upsert({
      where: { assignmentId_studentId: { assignmentId, studentId: id } },
      create: {
        assignmentId,
        studentId: id,
        fileUrl,
        linkUrl,
        text,
        status: submissionStatus as any,
        submittedAt: new Date(),
      },
      update: {
        ...(keepFile ? {} : { fileUrl }),
        linkUrl,
        text,
        status: submissionStatus as any,
        submittedAt: new Date(),
        grade: null, // reset grade on re-submit
        feedback: null,
        gradedAt: null,
        gradedByAi: false,
        gradedByType: null,
        gradedById: null,
        // a new version: the AI grader (self-paced groups) takes it again
        aiState: null,
        aiAttemptedAt: null,
        aiAttempts: 0,
      },
    });

    // Daily goal / streak
    await recordStudySafe(server.prisma, id, { assignments: 1 }, request.log);

    // Award XP for submitting assignment
    awardXP(id, 15, 'assignment_submitted', assignmentId).catch(() => {});

    // Self-paced group: the next lesson may unlock now; the AI grader checks the work (async, never blocks).
    // The course teacher is not notified (self-paced students are not theirs).
    if (access.selfPaced) {
      try {
        await advanceSelfPaced(server.prisma, id, courseId);
      } catch (err) {
        request.log.warn({ err }, 'self-paced advance failed');
      }
      kickAiGrading(server.prisma, submission.id, request.log);
    }

    // Notify teacher
    if (assignment.teacherId && !access.selfPaced) {
      const student = await server.prisma.student.findUnique({
        where: { id },
        select: { name: true },
      });

      await notify(server.prisma, {
        recipients: [{ userId: assignment.teacherId, userType: 'teacher' }],
        type: 'NEW_ASSIGNMENT',
        title: 'New Submission',
        message: `${student?.name || 'A student'} submitted "${assignment.title}"${isLate ? ' (late)' : ''}`,
        link: `/lms/teacher/courses/${courseId}/assignments?assignment=${assignmentId}`,
        inApp: {
          key: 'NEW_SUBMISSION',
          params: {
            student: student?.name || { az: 'Tələbə', ru: 'Студент', en: 'A student' },
            title: assignment.title,
            late: isLate ? { az: ' (gecikmə ilə)', ru: ' (с опозданием)', en: ' (late)' } : '',
          },
        },
      });
    }

    logServerEvent(server.prisma, request, {
      type: 'assignment_submit', courseId, assignmentId,
      meta: { late: !!isLate, hasFile: !!effectiveFile, hasLink: !!linkUrl },
    });

    return reply.status(201).send({ success: true, data: submission });
  });

  // GET /student/courses/:courseId/:assignmentId — Get single assignment detail (student)
  server.get('/student/courses/:courseId/:assignmentId', { preHandler: [studentAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { courseId, assignmentId } = request.params as { courseId: string; assignmentId: string };

    // Verify enrollment
    const enrollment = await server.prisma.studentCourse.findUnique({
      where: { studentId_courseId: { studentId: id, courseId } },
    });
    if (!enrollment) {
      return reply.status(403).send({ success: false, message: 'Not enrolled in this course' });
    }

    const assignment = await server.prisma.assignment.findFirst({
      where: { id: assignmentId, courseId, isActive: true },
      include: {
        course: { select: { id: true, titleAz: true, titleRu: true, titleEn: true } },
        teacher: { select: { id: true, nameAz: true, nameRu: true, nameEn: true, photo: true } },
        lesson: { select: { id: true, titleAz: true, titleRu: true, titleEn: true, order: true } },
        submissions: {
          where: { studentId: id },
          // internal AI-grading bookkeeping is not for the student (gradedByAi is)
          omit: { aiGradeMeta: true, aiState: true, aiAttemptedAt: true, aiAttempts: true, gradedById: true },
        },
      },
    });

    if (!assignment) {
      return reply.status(404).send({ success: false, message: 'Assignment not found' });
    }
    const access = await studentAccess(server.prisma, id, courseId);
    if (!assignmentOpen(assignment, access)) {
      return reply.status(403).send({ success: false, locked: true, message: LOCKED_MESSAGE });
    }

    return reply.send({ success: true, data: forStudent(assignment, await lessonNumbers(server.prisma, courseId), access) });
  });
}
