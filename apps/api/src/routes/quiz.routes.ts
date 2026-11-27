import { FastifyInstance } from 'fastify';
import { adminAuth, teacherAuth, studentAuth, adminOrTeacherAuth, anyAuth } from '../middleware/auth.middleware.js';
import { awardXP } from '../utils/gamification.js';


/** A lesson may only be linked if it belongs to the same course. Returns an error message or null. */
async function checkLesson(server: FastifyInstance, courseId: string, lessonId: string | null | undefined) {
  if (!lessonId) return null;
  const lesson = await server.prisma.lesson.findFirst({ where: { id: lessonId, courseId }, select: { id: true } });
  return lesson ? null : 'Lesson not found in this course';
}


/**
 * Max possible points of an attempt (skipped questions count as 0, not as "not asked"):
 * the drawn questions when the attempt has a random subset (questionIds), otherwise all quiz questions.
 */
async function quizMaxPoints(server: FastifyInstance, quizId: string, questionIds?: string[] | null) {
  const where = questionIds ? { quizId, id: { in: questionIds } } : { quizId };
  const agg = await server.prisma.quizQuestion.aggregate({ where, _sum: { points: true } });
  return agg._sum.points || 0;
}

const QUIZ_KINDS = ['LESSON', 'PRACTICE', 'EXAM'] as const;
type QuizKindValue = typeof QUIZ_KINDS[number];
const PRACTICE_CATEGORIES = ['materials', 'logic', 'interview'] as const;
/** Practice tests without an explicit passing score are considered passed at this score (%). */
const PRACTICE_DEFAULT_PASSING = 60;

/** Ids of the questions drawn for an attempt, or null when the attempt uses all quiz questions. */
function attemptQuestionIds(attempt: { questionIds: unknown }): string[] | null {
  return Array.isArray(attempt.questionIds) ? (attempt.questionIds as string[]) : null;
}

/** Effective passing score: the quiz's own, or the practice default for PRACTICE quizzes. */
function passMark(q: { passingScore: number | null; kind: string }): number | null {
  return q.passingScore || (q.kind === 'PRACTICE' ? PRACTICE_DEFAULT_PASSING : null);
}

function shuffled<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Per-student stats of one quiz from that student's attempts (newest first). */
function studentQuizStats(
  q: { maxAttempts: number; passingScore: number | null; kind: string },
  attempts: Array<{ id: string; score: number | null; status: string; [k: string]: any }>,
) {
  const bestAttempt = attempts
    .filter((a) => a.status === 'COMPLETED' || a.status === 'GRADED')
    .sort((a, b) => (b.score || 0) - (a.score || 0))[0] || null;
  const lastAttempt = attempts[0] || null;
  const attemptsUsed = attempts.filter((a) => a.status !== 'IN_PROGRESS').length;
  const unlimitedAttempts = q.maxAttempts === 0;
  const canRetake = unlimitedAttempts || attemptsUsed < q.maxAttempts;
  const hasInProgress = attempts.some((a) => a.status === 'IN_PROGRESS');
  const mark = passMark(q);
  const bestScore = bestAttempt ? bestAttempt.score : null;
  const passed = bestAttempt && mark ? (bestAttempt.score || 0) >= mark : null;
  return { bestAttempt, lastAttempt, attemptsUsed, canRetake, unlimitedAttempts, hasInProgress, bestScore, passed };
}

/**
 * Validates kind / category / questionsPerAttempt / maxAttempts of a create/update body.
 * Returns an error message or null; normalised values are written into `out`.
 */
function checkQuizSettings(
  body: { kind?: string; category?: string | null; questionsPerAttempt?: number | null; maxAttempts?: number | null },
  existing: { kind: string; category: string | null } | null,
  out: Record<string, any>,
): string | null {
  if (body.kind !== undefined) {
    if (!QUIZ_KINDS.includes(body.kind as QuizKindValue)) return `kind must be one of ${QUIZ_KINDS.join(', ')}`;
    out.kind = body.kind;
  }
  const kind = (body.kind ?? existing?.kind ?? 'LESSON') as QuizKindValue;
  const category = body.category !== undefined ? (body.category || null) : (existing?.category ?? null);
  if (kind === 'PRACTICE') {
    if (!category || !PRACTICE_CATEGORIES.includes(category as any)) {
      return `category must be one of ${PRACTICE_CATEGORIES.join(', ')} for practice quizzes`;
    }
    if (body.category !== undefined || body.kind !== undefined) out.category = category;
  } else if (body.category !== undefined || body.kind !== undefined) {
    out.category = null; // category only applies to practice quizzes
  }
  if (body.questionsPerAttempt !== undefined) {
    const n = body.questionsPerAttempt;
    if (n !== null && (!Number.isInteger(n) || n < 1)) return 'questionsPerAttempt must be a positive integer or null';
    out.questionsPerAttempt = n;
  }
  if (body.maxAttempts !== undefined && body.maxAttempts !== null) {
    const n = body.maxAttempts;
    if (!Number.isInteger(n) || n < 0) return 'maxAttempts must be a non-negative integer (0 = unlimited)';
    out.maxAttempts = n;
  }
  return null;
}

export async function quizRoutes(server: FastifyInstance) {
  // ==========================================
  // TEACHER/ADMIN ENDPOINTS
  // ==========================================

  // GET /courses/:courseId — Get quizzes for a course (teacher/admin)
  server.get('/courses/:courseId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { courseId } = request.params as { courseId: string };

    if (request.user.type !== 'admin') {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    const quizzes = await server.prisma.quiz.findMany({
      where: { courseId },
      include: {
        teacher: { select: { id: true, nameAz: true, nameRu: true, nameEn: true } },
        lesson: { select: { id: true, titleAz: true, titleRu: true, titleEn: true, order: true } },
        _count: { select: { questions: true, attempts: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    // Get stats for each quiz
    const quizzesWithStats = await Promise.all(
      quizzes.map(async (q) => {
        const completedAttempts = await server.prisma.quizAttempt.count({
          where: { quizId: q.id, status: { in: ['COMPLETED', 'GRADED'] } },
        });
        const avgScore = await server.prisma.quizAttempt.aggregate({
          where: { quizId: q.id, status: { in: ['COMPLETED', 'GRADED'] }, score: { not: null } },
          _avg: { score: true },
        });
        return {
          ...q,
          stats: {
            totalAttempts: q._count.attempts,
            completedAttempts,
            avgScore: avgScore._avg.score ? Math.round(avgScore._avg.score * 10) / 10 : null,
          },
        };
      })
    );

    return reply.send({ success: true, data: quizzesWithStats });
  });

  // POST /courses/:courseId — Create quiz (teacher/admin)
  server.post('/courses/:courseId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const isAdmin = request.user.type === 'admin';
    const { courseId } = request.params as { courseId: string };
    const body = request.body as {
      title: string;
      description?: string;
      lessonId?: string | null;
      timeLimit?: number;
      maxAttempts?: number;
      passingScore?: number;
      showResults?: boolean;
      shuffleQuestions?: boolean;
      kind?: string;
      category?: string | null;
      questionsPerAttempt?: number | null;
      questions?: Array<{
        type: string;
        question: string;
        options?: Array<{ id: string; text: string }>;
        correctAnswer: any;
        points?: number;
        explanation?: string;
        order?: number;
      }>;
    };

    if (!body.title) {
      return reply.status(400).send({ success: false, message: 'Title is required' });
    }
    const lessonError = await checkLesson(server, courseId, body.lessonId);
    if (lessonError) return reply.status(400).send({ success: false, message: lessonError });
    const settings: Record<string, any> = {};
    const settingsError = checkQuizSettings(body, null, settings);
    if (settingsError) return reply.status(400).send({ success: false, message: settingsError });

    if (!isAdmin) {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    const course = await server.prisma.course.findUnique({ where: { id: courseId } });
    if (!course) {
      return reply.status(404).send({ success: false, message: 'Course not found' });
    }

    const quiz = await server.prisma.quiz.create({
      data: {
        courseId,
        lessonId: body.lessonId || null,
        teacherId: isAdmin ? null : id,
        title: body.title,
        description: body.description || null,
        timeLimit: body.timeLimit || null,
        maxAttempts: settings.maxAttempts ?? 1,
        passingScore: body.passingScore || null,
        showResults: body.showResults !== undefined ? body.showResults : true,
        shuffleQuestions: body.shuffleQuestions || false,
        kind: settings.kind ?? 'LESSON',
        category: settings.category ?? null,
        questionsPerAttempt: settings.questionsPerAttempt ?? null,
        questions: body.questions ? {
          create: body.questions.map((q, idx) => ({
            type: q.type as any,
            question: q.question,
            options: q.options || undefined,
            correctAnswer: q.correctAnswer,
            points: q.points || 1,
            explanation: q.explanation || null,
            order: q.order !== undefined ? q.order : idx,
          })),
        } : undefined,
      },
      include: {
        teacher: { select: { id: true, nameAz: true, nameRu: true, nameEn: true } },
        lesson: { select: { id: true, titleAz: true, titleRu: true, titleEn: true, order: true } },
        questions: { orderBy: { order: 'asc' } },
      },
    });

    return reply.status(201).send({ success: true, data: quiz });
  });

  // GET /courses/:courseId/:quizId — Get single quiz with questions (teacher/admin)
  server.get('/courses/:courseId/:quizId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { courseId, quizId } = request.params as { courseId: string; quizId: string };

    if (request.user.type !== 'admin') {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    const quiz = await server.prisma.quiz.findFirst({
      where: { id: quizId, courseId },
      include: {
        teacher: { select: { id: true, nameAz: true, nameRu: true, nameEn: true } },
        lesson: { select: { id: true, titleAz: true, titleRu: true, titleEn: true, order: true } },
        questions: { orderBy: { order: 'asc' } },
        attempts: {
          include: {
            student: { select: { id: true, name: true, email: true, photo: true } },
            answers: true,
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!quiz) {
      return reply.status(404).send({ success: false, message: 'Quiz not found' });
    }

    return reply.send({ success: true, data: quiz });
  });

  // PUT /courses/:courseId/:quizId — Update quiz (teacher/admin)
  server.put('/courses/:courseId/:quizId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const isAdmin = request.user.type === 'admin';
    const { courseId, quizId } = request.params as { courseId: string; quizId: string };
    const body = request.body as {
      title?: string;
      description?: string;
      lessonId?: string | null;
      timeLimit?: number | null;
      maxAttempts?: number;
      passingScore?: number | null;
      showResults?: boolean;
      shuffleQuestions?: boolean;
      isActive?: boolean;
      isPublished?: boolean;
      kind?: string;
      category?: string | null;
      questionsPerAttempt?: number | null;
    };

    if (!isAdmin) {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    const existing = await server.prisma.quiz.findFirst({ where: { id: quizId, courseId } });
    if (!existing) {
      return reply.status(404).send({ success: false, message: 'Quiz not found' });
    }

    if (!isAdmin && existing.teacherId !== id) {
      return reply.status(403).send({ success: false, message: 'You can only edit your own quizzes' });
    }

    const updateData: any = {};
    const settingsError = checkQuizSettings(body, existing, updateData);
    if (settingsError) return reply.status(400).send({ success: false, message: settingsError });
    if (body.title !== undefined) updateData.title = body.title;
    if (body.lessonId !== undefined) {
      const lessonError = await checkLesson(server, courseId, body.lessonId);
      if (lessonError) return reply.status(400).send({ success: false, message: lessonError });
      updateData.lessonId = body.lessonId || null;
    }
    if (body.description !== undefined) updateData.description = body.description;
    if (body.timeLimit !== undefined) updateData.timeLimit = body.timeLimit;
    if (body.passingScore !== undefined) updateData.passingScore = body.passingScore;
    if (body.showResults !== undefined) updateData.showResults = body.showResults;
    if (body.shuffleQuestions !== undefined) updateData.shuffleQuestions = body.shuffleQuestions;
    if (body.isActive !== undefined) updateData.isActive = body.isActive;
    if (body.isPublished !== undefined) updateData.isPublished = body.isPublished;

    // If publishing for the first time, notify students
    if (body.isPublished && !existing.isPublished) {
      const enrollments = await server.prisma.studentCourse.findMany({
        where: { courseId, status: 'ACTIVE' },
        select: { studentId: true },
      });

      if (enrollments.length > 0) {
        await server.prisma.notification.createMany({
          data: enrollments.map((e) => ({
            userId: e.studentId,
            userType: 'student',
            type: 'NEW_QUIZ' as const,
            title: 'New Quiz Available',
            message: `A new quiz "${existing.title}" is now available${existing.timeLimit ? ` (${existing.timeLimit} min)` : ''}`,
            link: `/lms/student/courses/${courseId}/quizzes`,
          })),
        });
      }
    }

    const quiz = await server.prisma.quiz.update({
      where: { id: quizId },
      data: updateData,
      include: {
        teacher: { select: { id: true, nameAz: true, nameRu: true, nameEn: true } },
        lesson: { select: { id: true, titleAz: true, titleRu: true, titleEn: true, order: true } },
        questions: { orderBy: { order: 'asc' } },
      },
    });

    return reply.send({ success: true, data: quiz });
  });

  // DELETE /courses/:courseId/:quizId — Delete quiz (teacher/admin)
  server.delete('/courses/:courseId/:quizId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const isAdmin = request.user.type === 'admin';
    const { courseId, quizId } = request.params as { courseId: string; quizId: string };

    if (!isAdmin) {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    const existing = await server.prisma.quiz.findFirst({ where: { id: quizId, courseId } });
    if (!existing) {
      return reply.status(404).send({ success: false, message: 'Quiz not found' });
    }

    if (!isAdmin && existing.teacherId !== id) {
      return reply.status(403).send({ success: false, message: 'You can only delete your own quizzes' });
    }

    await server.prisma.quiz.delete({ where: { id: quizId } });
    return reply.send({ success: true, message: 'Quiz deleted' });
  });

  // ==========================================
  // QUESTION MANAGEMENT (teacher/admin)
  // ==========================================

  // POST /courses/:courseId/:quizId/questions — Add question to quiz
  server.post('/courses/:courseId/:quizId/questions', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.user;
    const isAdmin = request.user.type === 'admin';
    const { courseId, quizId } = request.params as { courseId: string; quizId: string };
    const body = request.body as {
      type: string;
      question: string;
      options?: Array<{ id: string; text: string }>;
      correctAnswer: any;
      points?: number;
      explanation?: string;
      order?: number;
    };

    if (!body.question || !body.type || body.correctAnswer === undefined) {
      return reply.status(400).send({ success: false, message: 'question, type, and correctAnswer are required' });
    }

    if (!isAdmin) {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) {
        return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
      }
    }

    const quiz = await server.prisma.quiz.findFirst({ where: { id: quizId, courseId } });
    if (!quiz) {
      return reply.status(404).send({ success: false, message: 'Quiz not found' });
    }

    // Get next order
    const lastQuestion = await server.prisma.quizQuestion.findFirst({
      where: { quizId },
      orderBy: { order: 'desc' },
    });
    const nextOrder = body.order !== undefined ? body.order : (lastQuestion ? lastQuestion.order + 1 : 0);

    const question = await server.prisma.quizQuestion.create({
      data: {
        quizId,
        type: body.type as any,
        question: body.question,
        options: body.options || undefined,
        correctAnswer: body.correctAnswer,
        points: body.points || 1,
        explanation: body.explanation || null,
        order: nextOrder,
      },
    });

    return reply.status(201).send({ success: true, data: question });
  });

  // PUT /questions/:questionId — Update question
  server.put('/questions/:questionId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { questionId } = request.params as { questionId: string };
    const body = request.body as {
      type?: string;
      question?: string;
      options?: Array<{ id: string; text: string }>;
      correctAnswer?: any;
      points?: number;
      explanation?: string;
      order?: number;
    };

    const existing = await server.prisma.quizQuestion.findUnique({
      where: { id: questionId },
      include: { quiz: { select: { courseId: true, teacherId: true } } },
    });

    if (!existing) {
      return reply.status(404).send({ success: false, message: 'Question not found' });
    }

    const updateData: any = {};
    if (body.type !== undefined) updateData.type = body.type;
    if (body.question !== undefined) updateData.question = body.question;
    if (body.options !== undefined) updateData.options = body.options;
    if (body.correctAnswer !== undefined) updateData.correctAnswer = body.correctAnswer;
    if (body.points !== undefined) updateData.points = body.points;
    if (body.explanation !== undefined) updateData.explanation = body.explanation;
    if (body.order !== undefined) updateData.order = body.order;

    const question = await server.prisma.quizQuestion.update({
      where: { id: questionId },
      data: updateData,
    });

    return reply.send({ success: true, data: question });
  });

  // DELETE /questions/:questionId — Delete question
  server.delete('/questions/:questionId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { questionId } = request.params as { questionId: string };

    const existing = await server.prisma.quizQuestion.findUnique({ where: { id: questionId } });
    if (!existing) {
      return reply.status(404).send({ success: false, message: 'Question not found' });
    }

    await server.prisma.quizQuestion.delete({ where: { id: questionId } });
    return reply.send({ success: true, message: 'Question deleted' });
  });

  // ==========================================
  // GRADE OPEN-ENDED / CODE ANSWERS (teacher/admin)
  // ==========================================

  // PUT /attempts/:attemptId/answers/:answerId/grade — Grade a single answer
  server.put('/attempts/:attemptId/answers/:answerId/grade', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { attemptId, answerId } = request.params as { attemptId: string; answerId: string };
    const body = request.body as {
      pointsEarned: number;
      isCorrect: boolean;
    };

    const answer = await server.prisma.quizAnswer.findFirst({
      where: { id: answerId, attemptId },
      include: {
        question: { select: { points: true, type: true } },
        attempt: { select: { quizId: true, studentId: true } },
      },
    });

    if (!answer) {
      return reply.status(404).send({ success: false, message: 'Answer not found' });
    }

    // Only allow grading open-ended and code questions
    if (!['OPEN_ENDED', 'CODE'].includes(answer.question.type)) {
      return reply.status(400).send({ success: false, message: 'Only open-ended and code answers can be manually graded' });
    }

    const updatedAnswer = await server.prisma.quizAnswer.update({
      where: { id: answerId },
      data: {
        isCorrect: body.isCorrect,
        pointsEarned: body.pointsEarned,
      },
    });

    // Recalculate attempt score if all answers are graded
    const allAnswers = await server.prisma.quizAnswer.findMany({
      where: { attemptId },
      include: { question: { select: { points: true } } },
    });

    const allGraded = allAnswers.every((a) => a.isCorrect !== null);

    if (allGraded) {
      const totalPoints = allAnswers.reduce((sum, a) => sum + (a.pointsEarned || 0), 0);
      const attemptQuiz = await server.prisma.quizAttempt.findUnique({ where: { id: attemptId }, select: { quizId: true, questionIds: true } });
      const maxPoints = attemptQuiz ? await quizMaxPoints(server, attemptQuiz.quizId, attemptQuestionIds(attemptQuiz)) : 0;
      const score = maxPoints > 0 ? Math.round((totalPoints / maxPoints) * 100 * 10) / 10 : 0;

      await server.prisma.quizAttempt.update({
        where: { id: attemptId },
        data: {
          score,
          totalPoints,
          maxPoints,
          status: 'GRADED',
        },
      });

      // Notify student
      const attempt = await server.prisma.quizAttempt.findUnique({
        where: { id: attemptId },
        include: { quiz: { select: { title: true, courseId: true } } },
      });

      if (attempt) {
        await server.prisma.notification.create({
          data: {
            userId: attempt.studentId,
            userType: 'student',
            type: 'QUIZ_GRADED',
            title: 'Quiz Graded',
            message: `Your quiz "${attempt.quiz.title}" has been fully graded. Score: ${score}%`,
            link: `/lms/student/courses/${attempt.quiz.courseId}/quizzes`,
          },
        });
      }
    }

    return reply.send({ success: true, data: updatedAnswer });
  });

  // ==========================================
  // STUDENT ENDPOINTS
  // ==========================================

  // GET /student/my — Get all quizzes for student's enrolled courses
  server.get('/student/my', { preHandler: [studentAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { courseId } = request.query as { courseId?: string };

    const enrollments = await server.prisma.studentCourse.findMany({
      where: { studentId: id, status: 'ACTIVE' },
      select: { courseId: true },
    });
    const courseIds = courseId ? [courseId] : enrollments.map((e) => e.courseId);

    if (courseIds.length === 0) {
      return reply.send({ success: true, data: [] });
    }

    const quizzes = await server.prisma.quiz.findMany({
      where: { courseId: { in: courseIds }, isActive: true, isPublished: true },
      include: {
        course: { select: { id: true, titleAz: true, titleRu: true, titleEn: true } },
        teacher: { select: { id: true, nameAz: true, nameRu: true, nameEn: true } },
        lesson: { select: { id: true, titleAz: true, titleRu: true, titleEn: true, order: true } },
        _count: { select: { questions: true } },
        attempts: {
          where: { studentId: id },
          select: { id: true, score: true, status: true, startedAt: true, completedAt: true },
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const data = quizzes.map((q) => ({
      ...q,
      attempts: undefined,
      ...studentQuizStats(q, q.attempts),
    }));

    return reply.send({ success: true, data });
  });

  // GET /student/courses/:courseId — Get quizzes for a specific course (student)
  server.get('/student/courses/:courseId', { preHandler: [studentAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { courseId } = request.params as { courseId: string };

    const enrollment = await server.prisma.studentCourse.findUnique({
      where: { studentId_courseId: { studentId: id, courseId } },
    });
    if (!enrollment) {
      return reply.status(403).send({ success: false, message: 'Not enrolled in this course' });
    }

    const quizzes = await server.prisma.quiz.findMany({
      where: { courseId, isActive: true, isPublished: true },
      include: {
        teacher: { select: { id: true, nameAz: true, nameRu: true, nameEn: true } },
        lesson: { select: { id: true, titleAz: true, titleRu: true, titleEn: true, order: true } },
        _count: { select: { questions: true } },
        attempts: {
          where: { studentId: id },
          select: { id: true, score: true, status: true, startedAt: true, completedAt: true, timeSpentSec: true },
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const data = quizzes.map((q) => ({
      ...q,
      attempts: undefined,
      ...studentQuizStats(q, q.attempts),
    }));

    return reply.send({ success: true, data });
  });

  // POST /student/courses/:courseId/:quizId/start — Start a quiz attempt
  server.post('/student/courses/:courseId/:quizId/start', { preHandler: [studentAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { courseId, quizId } = request.params as { courseId: string; quizId: string };

    // Verify enrollment
    const enrollment = await server.prisma.studentCourse.findUnique({
      where: { studentId_courseId: { studentId: id, courseId } },
    });
    if (!enrollment) {
      return reply.status(403).send({ success: false, message: 'Not enrolled in this course' });
    }

    // Get quiz
    const quiz = await server.prisma.quiz.findFirst({
      where: { id: quizId, courseId, isActive: true, isPublished: true },
      include: {
        questions: { orderBy: { order: 'asc' } },
      },
    });
    if (!quiz) {
      return reply.status(404).send({ success: false, message: 'Quiz not found or not published' });
    }

    if (quiz.questions.length === 0) {
      return reply.status(400).send({ success: false, message: 'Quiz has no questions' });
    }

    // Check if there's an existing in-progress attempt
    const existingInProgress = await server.prisma.quizAttempt.findFirst({
      where: { quizId, studentId: id, status: 'IN_PROGRESS' },
      include: {
        answers: true,
      },
    });

    if (existingInProgress) {
      // Return existing attempt with questions (no correct answers for student).
      // A random-subset attempt resumes with exactly the same drawn questions, in the drawn order.
      const drawnIds = attemptQuestionIds(existingInProgress);
      const byId = new Map(quiz.questions.map((q) => [q.id, q]));
      const questions = drawnIds
        ? drawnIds.map((qid) => byId.get(qid)).filter((q): q is (typeof quiz.questions)[number] => !!q)
        : quiz.shuffleQuestions
          ? shuffled(quiz.questions)
          : quiz.questions;

      const questionsForStudent = questions.map((q) => ({
        id: q.id,
        type: q.type,
        question: q.question,
        options: q.options,
        points: q.points,
        order: q.order,
        // Don't send correctAnswer or explanation during quiz
      }));

      return reply.send({
        success: true,
        data: {
          attempt: existingInProgress,
          questions: questionsForStudent,
          timeLimit: quiz.timeLimit,
        },
      });
    }

    // Check max attempts
    const completedAttempts = await server.prisma.quizAttempt.count({
      where: { quizId, studentId: id, status: { in: ['COMPLETED', 'GRADED', 'TIMED_OUT'] } },
    });

    // maxAttempts 0 = unlimited
    if (quiz.maxAttempts !== 0 && completedAttempts >= quiz.maxAttempts) {
      return reply.status(400).send({ success: false, message: `Maximum attempts (${quiz.maxAttempts}) reached` });
    }

    // Draw a random subset of the question bank when questionsPerAttempt is smaller than the bank
    const subset = quiz.questionsPerAttempt && quiz.questionsPerAttempt < quiz.questions.length
      ? shuffled(quiz.questions).slice(0, quiz.questionsPerAttempt)
      : null;
    const questions = subset
      ? (quiz.shuffleQuestions ? subset : [...subset].sort((a, b) => a.order - b.order))
      : quiz.shuffleQuestions
        ? shuffled(quiz.questions)
        : quiz.questions;

    // Create new attempt
    const attempt = await server.prisma.quizAttempt.create({
      data: {
        quizId,
        studentId: id,
        status: 'IN_PROGRESS',
        questionIds: subset ? questions.map((q) => q.id) : undefined,
      },
    });

    // Return questions (without correct answers)

    const questionsForStudent = questions.map((q) => ({
      id: q.id,
      type: q.type,
      question: q.question,
      options: q.options,
      points: q.points,
      order: q.order,
    }));

    return reply.status(201).send({
      success: true,
      data: {
        attempt,
        questions: questionsForStudent,
        timeLimit: quiz.timeLimit,
      },
    });
  });

  // POST /student/attempts/:attemptId/answer — Submit answer for a question
  server.post('/student/attempts/:attemptId/answer', { preHandler: [studentAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { attemptId } = request.params as { attemptId: string };
    const body = request.body as {
      questionId: string;
      answer: any; // ["selectedOptionId"] or ["text answer"]
    };

    if (!body.questionId || body.answer === undefined) {
      return reply.status(400).send({ success: false, message: 'questionId and answer are required' });
    }

    // Verify attempt belongs to student and is in progress
    const attempt = await server.prisma.quizAttempt.findFirst({
      where: { id: attemptId, studentId: id, status: 'IN_PROGRESS' },
      include: { quiz: { select: { timeLimit: true } } },
    });

    if (!attempt) {
      return reply.status(404).send({ success: false, message: 'Attempt not found or already completed' });
    }

    // Only questions of this quiz — and, for a random-subset attempt, only the drawn ones
    const drawnIds = attemptQuestionIds(attempt);
    if (drawnIds && !drawnIds.includes(body.questionId)) {
      return reply.status(400).send({ success: false, message: 'Question is not part of this attempt' });
    }

    // Check time limit
    if (attempt.quiz.timeLimit) {
      const elapsed = (Date.now() - attempt.startedAt.getTime()) / 1000 / 60; // minutes
      if (elapsed > attempt.quiz.timeLimit) {
        // Auto-complete with timeout
        await server.prisma.quizAttempt.update({
          where: { id: attemptId },
          data: { status: 'TIMED_OUT', completedAt: new Date() },
        });
        return reply.status(400).send({ success: false, message: 'Time limit exceeded' });
      }
    }

    // Get question to check answer
    const question = await server.prisma.quizQuestion.findUnique({
      where: { id: body.questionId },
    });

    if (!question || question.quizId !== attempt.quizId) {
      return reply.status(404).send({ success: false, message: 'Question not found' });
    }

    // Auto-grade for MC, MS, TF
    let isCorrect: boolean | null = null;
    let pointsEarned: number | null = null;

    const studentAnswer = Array.isArray(body.answer) ? body.answer : [body.answer];
    const correctAnswer = question.correctAnswer as any[];

    if (question.type === 'MULTIPLE_CHOICE' || question.type === 'TRUE_FALSE') {
      isCorrect = JSON.stringify(studentAnswer.sort()) === JSON.stringify(correctAnswer.sort());
      pointsEarned = isCorrect ? question.points : 0;
    } else if (question.type === 'MULTIPLE_SELECT') {
      isCorrect = JSON.stringify(studentAnswer.sort()) === JSON.stringify(correctAnswer.sort());
      pointsEarned = isCorrect ? question.points : 0;
    }
    // OPEN_ENDED and CODE: isCorrect = null (needs manual grading)

    // Upsert answer (allow changing answer before completion)
    const answer = await server.prisma.quizAnswer.upsert({
      where: { attemptId_questionId: { attemptId, questionId: body.questionId } },
      create: {
        attemptId,
        questionId: body.questionId,
        answer: studentAnswer,
        isCorrect,
        pointsEarned,
      },
      update: {
        answer: studentAnswer,
        isCorrect,
        pointsEarned,
      },
    });

    return reply.send({ success: true, data: answer });
  });

  // POST /student/attempts/:attemptId/complete — Complete quiz attempt
  server.post('/student/attempts/:attemptId/complete', { preHandler: [studentAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { attemptId } = request.params as { attemptId: string };

    const attempt = await server.prisma.quizAttempt.findFirst({
      where: { id: attemptId, studentId: id, status: 'IN_PROGRESS' },
      include: {
        quiz: {
          select: { id: true, title: true, courseId: true, showResults: true, passingScore: true, teacherId: true, kind: true },
        },
      },
    });

    if (!attempt) {
      return reply.status(404).send({ success: false, message: 'Attempt not found or already completed' });
    }

    // Get all answers for this attempt
    const answers = await server.prisma.quizAnswer.findMany({
      where: { attemptId },
      include: { question: { select: { points: true, type: true, correctAnswer: true, explanation: true } } },
    });

    // Calculate score (only for auto-graded questions)
    const totalPoints = answers.reduce((sum, a) => sum + (a.pointsEarned || 0), 0);
    const maxPoints = await quizMaxPoints(server, attempt.quiz.id, attemptQuestionIds(attempt));
    const hasManualGrading = answers.some((a) => a.isCorrect === null);
    const score = maxPoints > 0 ? Math.round((totalPoints / maxPoints) * 100 * 10) / 10 : 0;

    const timeSpentSec = Math.round((Date.now() - attempt.startedAt.getTime()) / 1000);

    const updatedAttempt = await server.prisma.quizAttempt.update({
      where: { id: attemptId },
      data: {
        status: hasManualGrading ? 'COMPLETED' : 'GRADED',
        score: hasManualGrading ? null : score,
        totalPoints,
        maxPoints,
        completedAt: new Date(),
        timeSpentSec,
      },
      include: {
        answers: {
          include: {
            question: {
              select: {
                id: true,
                type: true,
                question: true,
                options: true,
                correctAnswer: attempt.quiz.showResults ? true : false,
                explanation: attempt.quiz.showResults ? true : false,
                points: true,
              },
            },
          },
        },
      },
    });

    // Award XP for completing quiz
    awardXP(id, 20, 'quiz_completed', attempt.quizId).catch(() => {});
    // Bonus XP for high score (≥90%)
    if (!hasManualGrading && score >= 90) {
      awardXP(id, 30, 'quiz_high_score', attempt.quizId).catch(() => {});
    }

    // Notify teacher if there are open-ended questions to grade
    if (hasManualGrading && attempt.quiz.teacherId) {
      const student = await server.prisma.student.findUnique({
        where: { id },
        select: { name: true },
      });
      await server.prisma.notification.create({
        data: {
          userId: attempt.quiz.teacherId,
          userType: 'teacher',
          type: 'NEW_QUIZ' as const,
          title: 'Quiz Needs Grading',
          message: `${student?.name || 'A student'} completed "${attempt.quiz.title}" — has open-ended answers to grade`,
          link: `/lms/teacher/courses/${attempt.quiz.courseId}/quizzes`,
        },
      });
    }

    // Return results
    const result: any = {
      attempt: updatedAttempt,
      score: hasManualGrading ? null : score,
      totalPoints,
      maxPoints,
      timeSpentSec,
      hasManualGrading,
      passed: passMark(attempt.quiz) ? score >= passMark(attempt.quiz)! : null,
    };

    // Include correct answers if showResults is true
    if (attempt.quiz.showResults) {
      result.answers = updatedAttempt.answers;
    }

    return reply.send({ success: true, data: result });
  });

  // GET /student/attempts/:attemptId/results — Get quiz results (after completion)
  server.get('/student/attempts/:attemptId/results', { preHandler: [studentAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { attemptId } = request.params as { attemptId: string };

    const attempt = await server.prisma.quizAttempt.findFirst({
      where: { id: attemptId, studentId: id, status: { in: ['COMPLETED', 'GRADED', 'TIMED_OUT'] } },
      include: {
        quiz: {
          select: { title: true, showResults: true, passingScore: true, courseId: true, kind: true },
        },
        answers: {
          include: {
            question: true,
          },
        },
      },
    });

    if (!attempt) {
      return reply.status(404).send({ success: false, message: 'Completed attempt not found' });
    }

    // Strip correct answers if showResults is false
    const data: any = { ...attempt };
    if (!attempt.quiz.showResults) {
      data.answers = data.answers.map((a: any) => ({
        ...a,
        question: {
          ...a.question,
          correctAnswer: undefined,
          explanation: undefined,
        },
      }));
    }

    return reply.send({
      success: true,
      data: {
        ...data,
        passed: passMark(attempt.quiz) && attempt.score !== null
          ? attempt.score >= passMark(attempt.quiz)!
          : null,
      },
    });
  });

  // ==========================================
  // PRACTICE BOARD (Тренажёр тестов)
  // ==========================================

  // GET /student/courses/:courseId/practice — published practice tests of a course grouped by category, with my stats
  server.get('/student/courses/:courseId/practice', { preHandler: [studentAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { courseId } = request.params as { courseId: string };

    const enrollment = await server.prisma.studentCourse.findUnique({
      where: { studentId_courseId: { studentId: id, courseId } },
    });
    if (!enrollment) {
      return reply.status(403).send({ success: false, message: 'Not enrolled in this course' });
    }

    const quizzes = await server.prisma.quiz.findMany({
      where: { courseId, kind: 'PRACTICE', isActive: true, isPublished: true },
      include: {
        _count: { select: { questions: true } },
        attempts: {
          where: { studentId: id },
          select: { id: true, score: true, status: true, startedAt: true, completedAt: true },
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    const categories: Record<string, any[]> = Object.fromEntries(PRACTICE_CATEGORIES.map((c) => [c, []]));
    for (const q of quizzes) {
      const stats = studentQuizStats(q, q.attempts);
      const bank = q._count.questions;
      const item = {
        id: q.id,
        courseId: q.courseId,
        title: q.title,
        description: q.description,
        kind: q.kind,
        category: q.category,
        timeLimit: q.timeLimit,
        maxAttempts: q.maxAttempts,
        passingScore: passMark(q),
        questionsPerAttempt: q.questionsPerAttempt,
        questionBankSize: bank,
        questionsInAttempt: q.questionsPerAttempt ? Math.min(q.questionsPerAttempt, bank) : bank,
        attemptsUsed: stats.attemptsUsed,
        bestScore: stats.bestScore,
        bestAttemptId: stats.bestAttempt?.id ?? null,
        passed: stats.passed,
        canRetake: stats.canRetake,
        unlimitedAttempts: stats.unlimitedAttempts,
        hasInProgress: stats.hasInProgress,
        lastActivity: stats.lastAttempt ? (stats.lastAttempt.completedAt || stats.lastAttempt.startedAt) : null,
      };
      (categories[q.category && categories[q.category] ? q.category : 'materials']).push(item);
    }

    return reply.send({ success: true, data: { courseId, categories } });
  });

  // GET /practice/:courseId/leaderboard?period=all|month|week — course practice leaderboard
  // (students enrolled in the course, teachers of the course, admins)
  server.get('/practice/:courseId/leaderboard', { preHandler: [anyAuth] }, async (request, reply) => {
    const { id, type } = request.user;
    const { courseId } = request.params as { courseId: string };
    const { period: rawPeriod } = request.query as { period?: string };
    const period = rawPeriod === 'month' || rawPeriod === 'week' ? rawPeriod : 'all';

    if (type === 'student') {
      const enrollment = await server.prisma.studentCourse.findUnique({
        where: { studentId_courseId: { studentId: id, courseId } },
      });
      if (!enrollment) return reply.status(403).send({ success: false, message: 'Not enrolled in this course' });
    } else if (type === 'teacher') {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: id, courseId } },
      });
      if (!tc) return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
    } else if (type !== 'admin') {
      return reply.status(403).send({ success: false, message: 'Access denied' });
    }

    const enrollments = await server.prisma.studentCourse.findMany({
      where: { courseId, status: 'ACTIVE', student: { isActive: true } },
      select: { student: { select: { id: true, name: true, photo: true } } },
    });
    const students = new Map(enrollments.map((e) => [e.student.id, e.student]));

    const practiceQuizzes = await server.prisma.quiz.findMany({
      where: { courseId, kind: 'PRACTICE' },
      select: { id: true, passingScore: true, kind: true },
    });
    const quizMap = new Map(practiceQuizzes.map((q) => [q.id, q]));

    // Rolling windows: week = last 7 days, month = last 30 days
    const since = period === 'week' ? new Date(Date.now() - 7 * 86400_000)
      : period === 'month' ? new Date(Date.now() - 30 * 86400_000)
      : null;

    const attempts = students.size && quizMap.size ? await server.prisma.quizAttempt.findMany({
      where: {
        quizId: { in: [...quizMap.keys()] },
        studentId: { in: [...students.keys()] },
        status: { in: ['COMPLETED', 'GRADED'] },
        ...(since ? { completedAt: { gte: since } } : {}),
      },
      select: { quizId: true, studentId: true, score: true, completedAt: true },
    }) : [];

    const perStudent = new Map<string, { attempts: number; best: Map<string, number | null>; lastActivity: Date | null }>();
    for (const a of attempts) {
      let s = perStudent.get(a.studentId);
      if (!s) { s = { attempts: 0, best: new Map(), lastActivity: null }; perStudent.set(a.studentId, s); }
      s.attempts++;
      const prev = s.best.get(a.quizId);
      if (a.score !== null && (prev === undefined || prev === null || a.score > prev)) s.best.set(a.quizId, a.score);
      else if (prev === undefined) s.best.set(a.quizId, null); // awaiting manual grading
      if (a.completedAt && (!s.lastActivity || a.completedAt > s.lastActivity)) s.lastActivity = a.completedAt;
    }

    const rows = [...perStudent.entries()].map(([studentId, s]) => {
      const scored = [...s.best.entries()].filter(([, v]) => v !== null) as Array<[string, number]>;
      const testsPassed = scored.filter(([qid, v]) => {
        const mark = passMark(quizMap.get(qid)!);
        return mark !== null && v >= mark;
      }).length;
      const avgBestScore = scored.length
        ? Math.round((scored.reduce((sum, [, v]) => sum + v, 0) / scored.length) * 10) / 10
        : 0;
      const st = students.get(studentId)!;
      return {
        studentId,
        name: st.name,
        photo: st.photo,
        testsPassed,
        testsAttempted: s.best.size,
        attempts: s.attempts,
        avgBestScore,
        lastActivity: s.lastActivity,
        isMe: type === 'student' && studentId === id,
      };
    });

    rows.sort((a, b) => b.testsPassed - a.testsPassed || b.avgBestScore - a.avgBestScore || a.attempts - b.attempts);
    const ranked = rows.map((r, i) => ({ rank: i + 1, ...r }));

    return reply.send({
      success: true,
      data: {
        courseId,
        period,
        totalPracticeTests: practiceQuizzes.length,
        rows: ranked,
        me: ranked.find((r) => r.isMe) || null,
      },
    });
  });
}
