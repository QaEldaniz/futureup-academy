import { FastifyInstance, FastifyReply } from 'fastify';
import { adminAuth, teacherAuth, studentAuth, adminOrTeacherAuth, anyAuth } from '../middleware/auth.middleware.js';
import { awardXP } from '../utils/gamification.js';
import { logServerEvent } from '../utils/events.js';
import { notify } from '../utils/notify.js';
import { recordStudySafe } from '../utils/habit.js';
import { studentAccess, studentAccessMap, quizOpen, isTrainer, trainerQuestionAllowed, REAL_STUDENT } from '../utils/lesson-access.js';
import { advanceSelfPaced, hidesSelfPaced, isSelfPacedEnrollment, staffEnrollmentWhere, staffStudentWhere } from '../utils/self-paced.js';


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

/** Teacher must be assigned to the course; admins always pass. */
async function hasCourseAccess(server: FastifyInstance, user: { id: string; type: string }, courseId: string) {
  if (user.type === 'admin') return true;
  if (user.type !== 'teacher') return false;
  const tc = await server.prisma.teacherCourse.findUnique({
    where: { teacherId_courseId: { teacherId: user.id, courseId } },
  });
  return !!tc;
}

const FINISHED = ['COMPLETED', 'GRADED', 'TIMED_OUT'] as const;

/**
 * Grace after the time limit: answers and completion that arrive this late are still accepted
 * (network latency, an offline buffer of the app flushed right after reconnect). Later → TIME_EXPIRED.
 */
export const QUIZ_TIME_GRACE_SEC = 30;
/** True when an attempt with a time limit is past its deadline plus the grace period. */
function pastDeadline(startedAt: Date, timeLimitMin: number | null | undefined, now = Date.now()) {
  return !!timeLimitMin && now > startedAt.getTime() + timeLimitMin * 60_000 + QUIZ_TIME_GRACE_SEC * 1000;
}
const TIME_EXPIRED = { success: false, code: 'TIME_EXPIRED', message: 'Time limit exceeded' } as const;
const isFinished = (status: string) => (FINISHED as readonly string[]).includes(status);

/**
 * Closes an attempt whose time limit ran out, keeping its result: the score is computed from the
 * answers given so far (null while open/code answers await manual grading).
 */
async function finalizeTimedOut(
  server: FastifyInstance,
  attempt: { id: string; quizId: string; startedAt: Date; questionIds: unknown },
  timeLimitMin: number,
) {
  const answers = await server.prisma.quizAnswer.findMany({ where: { attemptId: attempt.id } });
  const totalPoints = answers.reduce((sum, a) => sum + (a.pointsEarned || 0), 0);
  const maxPoints = await quizMaxPoints(server, attempt.quizId, attemptQuestionIds(attempt));
  const hasManualGrading = answers.some((a) => a.isCorrect === null);
  const score = maxPoints > 0 ? Math.round((totalPoints / maxPoints) * 100 * 10) / 10 : 0;
  const end = new Date(Math.min(Date.now(), attempt.startedAt.getTime() + timeLimitMin * 60_000));
  return server.prisma.quizAttempt.update({
    where: { id: attempt.id },
    data: {
      status: 'TIMED_OUT',
      score: hasManualGrading ? null : score,
      totalPoints,
      maxPoints,
      completedAt: end,
      timeSpentSec: Math.round((end.getTime() - attempt.startedAt.getTime()) / 1000),
    },
  });
}

/**
 * An answer as the student sees it while the attempt is still open: no `isCorrect` / `pointsEarned`,
 * otherwise a student could probe the right option by re-answering until "correct" comes back.
 * Correctness is revealed only after completion (complete / results, respecting `showResults`).
 */
function openAnswer(a: { id: string; attemptId: string; questionId: string; answer: unknown; createdAt: Date }) {
  return { id: a.id, attemptId: a.attemptId, questionId: a.questionId, answer: a.answer, createdAt: a.createdAt };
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
        _count: { select: { questions: true, attempts: { where: { student: REAL_STUDENT } } } },
      },
      orderBy: { createdAt: 'desc' },
    });

    // Get stats for each quiz
    const quizzesWithStats = await Promise.all(
      quizzes.map(async (q) => {
        const completedAttempts = await server.prisma.quizAttempt.count({
          where: { quizId: q.id, status: { in: ['COMPLETED', 'GRADED'] }, student: REAL_STUDENT },
        });
        const avgScore = await server.prisma.quizAttempt.aggregate({
          where: { quizId: q.id, status: { in: ['COMPLETED', 'GRADED'] }, score: { not: null }, student: REAL_STUDENT },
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

  // GET /courses/:courseId/:quizId/stats — per-student results + aggregates + per-question difficulty
  // Every attempt counts, including the very first one and unfinished (IN_PROGRESS) ones.
  server.get('/courses/:courseId/:quizId/stats', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { courseId, quizId } = request.params as { courseId: string; quizId: string };
    if (!(await hasCourseAccess(server, request.user, courseId))) {
      return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
    }

    const quiz = await server.prisma.quiz.findFirst({
      where: { id: quizId, courseId },
      include: { questions: { orderBy: { order: 'asc' } } },
    });
    if (!quiz) return reply.status(404).send({ success: false, message: 'Quiz not found' });

    const [enrollments, attempts] = await Promise.all([
      server.prisma.studentCourse.findMany({
        where: { courseId, student: REAL_STUDENT, ...staffEnrollmentWhere(request.user) },
        select: { status: true, student: { select: { id: true, name: true, email: true, photo: true } } },
      }),
      server.prisma.quizAttempt.findMany({
        // teachers: without students of self-paced groups
        where: { quizId, student: staffStudentWhere(request.user, courseId) },
        include: {
          student: { select: { id: true, name: true, email: true, photo: true } },
          answers: { select: { id: true, questionId: true, isCorrect: true, pointsEarned: true, answer: true } },
        },
        orderBy: { startedAt: 'asc' },
      }),
    ]);

    const mark = passMark(quiz);
    type Row = {
      student: { id: string; name: string; email: string; photo: string | null };
      enrollmentStatus: string | null;
      attempts: typeof attempts;
    };
    const rowsMap = new Map<string, Row>();
    for (const e of enrollments) rowsMap.set(e.student.id, { student: e.student, enrollmentStatus: e.status, attempts: [] });
    for (const a of attempts) {
      let r = rowsMap.get(a.studentId);
      if (!r) { r = { student: a.student, enrollmentStatus: null, attempts: [] }; rowsMap.set(a.studentId, r); }
      r.attempts.push(a);
    }

    const brief = (a: (typeof attempts)[number] | undefined | null) => a ? {
      id: a.id, score: a.score, status: a.status, startedAt: a.startedAt, completedAt: a.completedAt, timeSpentSec: a.timeSpentSec,
    } : null;

    const students = [...rowsMap.values()].map((r) => {
      const finished = r.attempts.filter((a) => isFinished(a.status));
      const scored = finished.filter((a) => a.score !== null);
      const first = finished[0] || null;
      const last = finished[finished.length - 1] || null;
      const best = scored.reduce<(typeof attempts)[number] | null>((m, a) => (!m || (a.score || 0) > (m.score || 0) ? a : m), null);
      const totalTimeSec = r.attempts.reduce((s, a) => s + (a.timeSpentSec || 0), 0);
      return {
        student: r.student,
        enrollmentStatus: r.enrollmentStatus,
        attemptsCount: r.attempts.length,
        finishedCount: finished.length,
        inProgressCount: r.attempts.filter((a) => a.status === 'IN_PROGRESS').length,
        firstScore: first?.score ?? null,
        bestScore: best?.score ?? null,
        lastScore: last?.score ?? null,
        passed: best && mark !== null ? (best.score || 0) >= mark : null,
        totalTimeSec,
        firstAttemptAt: r.attempts[0]?.startedAt || null,
        lastAttemptAt: r.attempts.length ? (r.attempts[r.attempts.length - 1].completedAt || r.attempts[r.attempts.length - 1].startedAt) : null,
        first: brief(first),
        best: brief(best),
        last: brief(last),
        attempts: r.attempts.map((a) => ({
          ...brief(a),
          totalPoints: a.totalPoints,
          maxPoints: a.maxPoints,
          answered: a.answers.length,
          correct: a.answers.filter((x) => x.isCorrect === true).length,
          pendingGrading: a.answers.filter((x) => x.isCorrect === null).length,
        })),
      };
    }).sort((a, b) => (b.bestScore ?? -1) - (a.bestScore ?? -1) || a.student.name.localeCompare(b.student.name));

    const avg = (xs: number[]) => xs.length ? Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * 10) / 10 : null;
    const started = students.filter((s) => s.attemptsCount > 0);
    const withResult = students.filter((s) => s.finishedCount > 0);
    const passedCount = students.filter((s) => s.passed === true).length;
    const enrolled = students.filter((s) => s.enrollmentStatus !== null);

    // Per question: shown = finished attempts that included it (drawn subset, or all questions that
    // existed when the attempt started); answered/correct/wrong/pending from the answers.
    const finishedAttempts = attempts.filter((a) => isFinished(a.status));
    const questions = quiz.questions.map((q) => {
      let shown = 0, answered = 0, correct = 0, wrong = 0, pending = 0;
      const optionCounts: Record<string, number> = {};
      for (const a of finishedAttempts) {
        const drawn = attemptQuestionIds(a);
        const included = drawn ? drawn.includes(q.id) : q.createdAt <= a.startedAt || a.answers.some((x) => x.questionId === q.id);
        if (!included) continue;
        shown++;
        const ans = a.answers.find((x) => x.questionId === q.id);
        if (!ans) continue;
        answered++;
        if (ans.isCorrect === true) correct++;
        else if (ans.isCorrect === false) wrong++;
        else pending++;
        if (Array.isArray(ans.answer) && q.options) {
          for (const v of ans.answer as unknown[]) if (typeof v === 'string') optionCounts[v] = (optionCounts[v] || 0) + 1;
        }
      }
      return {
        id: q.id,
        order: q.order,
        type: q.type,
        question: q.question,
        options: q.options,
        correctAnswer: q.correctAnswer,
        points: q.points,
        shown,
        answered,
        skipped: shown - answered,
        correct,
        wrong,
        pending,
        correctPct: shown > 0 ? Math.round((correct / shown) * 1000) / 10 : null,
        optionCounts,
      };
    }).sort((a, b) => (a.correctPct ?? 101) - (b.correctPct ?? 101));

    return reply.send({
      success: true,
      data: {
        quiz: {
          id: quiz.id, title: quiz.title, kind: quiz.kind, maxAttempts: quiz.maxAttempts,
          passingScore: mark, questionsPerAttempt: quiz.questionsPerAttempt, questionCount: quiz.questions.length,
        },
        aggregates: {
          enrolledStudents: enrolled.length,
          startedStudents: started.length,
          finishedStudents: withResult.length,
          notStartedStudents: enrolled.filter((s) => s.attemptsCount === 0).map((s) => s.student),
          totalAttempts: attempts.length,
          finishedAttempts: finishedAttempts.length,
          inProgressAttempts: attempts.filter((a) => a.status === 'IN_PROGRESS').length,
          avgFirstScore: avg(withResult.map((s) => s.firstScore).filter((x): x is number => x !== null)),
          avgBestScore: avg(withResult.map((s) => s.bestScore).filter((x): x is number => x !== null)),
          avgLastScore: avg(withResult.map((s) => s.lastScore).filter((x): x is number => x !== null)),
          passedStudents: passedCount,
          passRate: mark !== null && withResult.length ? Math.round((passedCount / withResult.length) * 1000) / 10 : null,
          avgTimeSec: avg(finishedAttempts.map((a) => a.timeSpentSec).filter((x): x is number => x !== null)),
        },
        students,
        questions,
      },
    });
  });

  // GET /courses/:courseId/students/:studentId/attempts — every quiz of the course with this student's attempts
  server.get('/courses/:courseId/students/:studentId/attempts', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { courseId, studentId } = request.params as { courseId: string; studentId: string };
    if (!(await hasCourseAccess(server, request.user, courseId))) {
      return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
    }
    if (hidesSelfPaced(request.user) && await isSelfPacedEnrollment(server.prisma, studentId, courseId)) {
      return reply.status(404).send({ success: false, message: 'Student is not enrolled in this course' });
    }
    const quizzes = await server.prisma.quiz.findMany({
      where: { courseId },
      include: {
        lesson: { select: { id: true, titleAz: true, titleRu: true, titleEn: true, order: true } },
        _count: { select: { questions: true } },
        attempts: {
          where: { studentId },
          select: {
            id: true, score: true, status: true, startedAt: true, completedAt: true, timeSpentSec: true,
            totalPoints: true, maxPoints: true, _count: { select: { answers: true } },
          },
          orderBy: { startedAt: 'asc' },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    const enrollment = await server.prisma.studentCourse.findUnique({
      where: { studentId_courseId: { studentId, courseId } },
    });
    if (!enrollment && quizzes.every((q) => q.attempts.length === 0)) {
      return reply.status(404).send({ success: false, message: 'Student is not enrolled in this course' });
    }

    const data = quizzes.map((q) => {
      const finished = q.attempts.filter((a) => isFinished(a.status));
      const scored = finished.filter((a) => a.score !== null);
      const best = scored.reduce<number | null>((m, a) => (m === null || (a.score || 0) > m ? a.score : m), null);
      const mark = passMark(q);
      return {
        id: q.id, title: q.title, kind: q.kind, category: q.category, isPublished: q.isPublished,
        lesson: q.lesson, questionCount: q._count.questions, maxAttempts: q.maxAttempts, passingScore: mark,
        attemptsCount: q.attempts.length,
        firstScore: finished[0]?.score ?? null,
        bestScore: best,
        lastScore: finished[finished.length - 1]?.score ?? null,
        passed: best !== null && mark !== null ? best >= mark : null,
        totalTimeSec: q.attempts.reduce((s, a) => s + (a.timeSpentSec || 0), 0),
        attempts: q.attempts,
      };
    });
    const taken = data.filter((q) => q.attemptsCount > 0);
    return reply.send({
      success: true,
      data: {
        quizzes: data,
        summary: {
          quizzes: data.length,
          taken: taken.length,
          passed: data.filter((q) => q.passed === true).length,
          totalAttempts: taken.reduce((s, q) => s + q.attemptsCount, 0),
          avgBestScore: (() => {
            const xs = taken.map((q) => q.bestScore).filter((x): x is number => x !== null);
            return xs.length ? Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * 10) / 10 : null;
          })(),
        },
      },
    });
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

    // If publishing for the first time, notify students. A quiz of a lesson that is not opened for the
    // student's group stays hidden until then, so its title must not leak through a notification
    // (same rule as assignments). Quizzes/exams without a lesson: everyone enrolled, as before.
    if (body.isPublished && !existing.isPublished) {
      const lessonId = updateData.lessonId !== undefined ? (updateData.lessonId as string | null) : existing.lessonId;
      const activeEnrollments = await server.prisma.studentCourse.findMany({
        where: { courseId, status: 'ACTIVE' },
        select: { studentId: true },
      });
      const enrollments: typeof activeEnrollments = [];
      for (const e of activeEnrollments) {
        if (!lessonId || (await studentAccess(server.prisma, e.studentId, courseId)).openIds.has(lessonId)) {
          enrollments.push(e);
        }
      }

      if (enrollments.length > 0) {
        await notify(server.prisma, {
          recipients: enrollments.map((e) => ({ userId: e.studentId, userType: 'student' })),
          type: 'NEW_QUIZ',
          title: 'New Quiz Available',
          message: `A new quiz "${existing.title}" is now available${existing.timeLimit ? ` (${existing.timeLimit} min)` : ''}`,
          link: `/lms/student/courses/${courseId}/quizzes`,
          push: { key: 'NEW_QUIZ', params: { title: existing.title } },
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

    // Student results are never thrown away implicitly: a quiz that has attempts can only be
    // unpublished/deactivated. An admin can still force the delete with ?force=true.
    const attemptCount = await server.prisma.quizAttempt.count({ where: { quizId } });
    const { force } = request.query as { force?: string };
    if (attemptCount > 0 && !(isAdmin && force === 'true')) {
      return reply.status(409).send({
        success: false,
        code: 'QUIZ_HAS_ATTEMPTS',
        attempts: attemptCount,
        message: `This quiz has ${attemptCount} student attempt(s) and cannot be deleted — unpublish it instead to keep the results.`,
      });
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
    if (!(await hasCourseAccess(server, request.user, existing.quiz.courseId))) {
      return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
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

    const existing = await server.prisma.quizQuestion.findUnique({
      where: { id: questionId },
      include: { quiz: { select: { courseId: true } } },
    });
    if (!existing) {
      return reply.status(404).send({ success: false, message: 'Question not found' });
    }
    if (!(await hasCourseAccess(server, request.user, existing.quiz.courseId))) {
      return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
    }

    // Deleting a question would cascade-delete students' answers to it (and break past scores).
    // Once a question has been answered it can only be edited, not deleted.
    const answerCount = await server.prisma.quizAnswer.count({ where: { questionId } });
    if (answerCount > 0) {
      return reply.status(409).send({
        success: false,
        code: 'QUESTION_HAS_ANSWERS',
        answers: answerCount,
        message: `Students have already answered this question (${answerCount} answer(s)); it cannot be deleted. Edit it instead, or create a new version of the quiz.`,
      });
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
    const gradeQuiz = await server.prisma.quiz.findUnique({ where: { id: answer.attempt.quizId }, select: { courseId: true } });
    if (!gradeQuiz || !(await hasCourseAccess(server, request.user, gradeQuiz.courseId))) {
      return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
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
        await notify(server.prisma, {
          recipients: [{ userId: attempt.studentId, userType: 'student' }],
          type: 'QUIZ_GRADED',
          title: 'Quiz Graded',
          message: `Your quiz "${attempt.quiz.title}" has been fully graded. Score: ${score}%`,
          link: `/lms/student/courses/${attempt.quiz.courseId}/quizzes`,
          push: { key: 'QUIZ_GRADED', params: { title: attempt.quiz.title, score } },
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

    // Group access: quizzes of closed lessons are hidden; closed exams are listed as locked
    const accessMap = await studentAccessMap(server.prisma, id, quizzes.map((q) => q.courseId));
    const data = quizzes
      .filter((q) => !q.lessonId || accessMap.get(q.courseId)!.openIds.has(q.lessonId))
      .map((q) => ({
        ...q,
        attempts: undefined,
        locked: !quizOpen(q, accessMap.get(q.courseId)!),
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

    const access = await studentAccess(server.prisma, id, courseId);
    const data = quizzes
      .filter((q) => !q.lessonId || access.openIds.has(q.lessonId))
      .map((q) => ({
        ...q,
        attempts: undefined,
        locked: !quizOpen(q, access),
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

    // Group access: lesson quizzes follow the lesson, exams are opened by the teacher,
    // the module trainer draws only questions of lessons opened for the group
    const access = await studentAccess(server.prisma, id, courseId);
    if (!quizOpen(quiz, access)) {
      return reply.status(403).send({ success: false, locked: true, message: 'This test has not been opened by the teacher yet' });
    }
    const trainerFiltered = isTrainer(quiz) && quiz.questions.some((q) => !trainerQuestionAllowed(q, access));
    if (trainerFiltered) {
      quiz.questions = quiz.questions.filter((q) => trainerQuestionAllowed(q, access));
      if (quiz.questions.length === 0) {
        return reply.status(403).send({ success: false, locked: true, message: 'No lessons of this module are open yet' });
      }
    }

    if (quiz.questions.length === 0) {
      return reply.status(400).send({ success: false, message: 'Quiz has no questions' });
    }

    // Check if there's an existing in-progress attempt
    let existingInProgress = await server.prisma.quizAttempt.findFirst({
      where: { quizId, studentId: id, status: 'IN_PROGRESS' },
      include: {
        answers: true,
      },
    });

    // An abandoned attempt whose time ran out is closed with the result it has (not resumed)
    if (existingInProgress && pastDeadline(existingInProgress.startedAt, quiz.timeLimit)) {
      await finalizeTimedOut(server, existingInProgress, quiz.timeLimit!);
      existingInProgress = null;
    }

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
          attempt: { ...existingInProgress, answers: existingInProgress.answers.map(openAnswer) },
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
    // (a filtered module trainer always stores the drawn ids, so scoring/answers use only allowed questions)
    const subset = quiz.questionsPerAttempt && quiz.questionsPerAttempt < quiz.questions.length
      ? shuffled(quiz.questions).slice(0, quiz.questionsPerAttempt)
      : trainerFiltered ? shuffled(quiz.questions) : null;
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
    logServerEvent(server.prisma, request, {
      type: 'quiz_start', courseId, quizId, lessonId: quiz.lessonId,
      meta: { attemptId: attempt.id, questions: questions.length, kind: quiz.kind },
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

  /** 400 TIME_EXPIRED when the attempt was closed by the time limit, otherwise 404. */
  async function attemptNotInProgress(attemptId: string, studentId: string, reply: FastifyReply) {
    const closed = await server.prisma.quizAttempt.findFirst({ where: { id: attemptId, studentId }, select: { status: true } });
    if (closed?.status === 'TIMED_OUT') return reply.status(400).send(TIME_EXPIRED);
    return reply.status(404).send({ success: false, code: 'ATTEMPT_NOT_IN_PROGRESS', message: 'Attempt not found or already completed' });
  }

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
      include: { quiz: { select: { timeLimit: true, courseId: true } } },
    });

    if (!attempt) {
      return attemptNotInProgress(attemptId, id, reply);
    }

    // Only questions of this quiz — and, for a random-subset attempt, only the drawn ones
    const drawnIds = attemptQuestionIds(attempt);
    if (drawnIds && !drawnIds.includes(body.questionId)) {
      return reply.status(400).send({ success: false, message: 'Question is not part of this attempt' });
    }

    // Check time limit (answers within the grace period are still accepted)
    if (pastDeadline(attempt.startedAt, attempt.quiz.timeLimit)) {
      // Auto-complete with timeout — the answers given so far are scored and kept
      await finalizeTimedOut(server, attempt, attempt.quiz.timeLimit!);
      return reply.status(400).send(TIME_EXPIRED);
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

    logServerEvent(server.prisma, request, {
      type: 'quiz_answer', courseId: attempt.quiz.courseId, quizId: attempt.quizId,
      meta: { attemptId, questionId: body.questionId, correct: isCorrect === null ? 'pending' : isCorrect },
    });

    return reply.send({ success: true, data: openAnswer(answer) });
  });

  // POST /student/attempts/:attemptId/complete — Complete quiz attempt
  server.post('/student/attempts/:attemptId/complete', { preHandler: [studentAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { attemptId } = request.params as { attemptId: string };

    const attempt = await server.prisma.quizAttempt.findFirst({
      where: { id: attemptId, studentId: id, status: 'IN_PROGRESS' },
      include: {
        quiz: {
          select: { id: true, title: true, courseId: true, showResults: true, passingScore: true, teacherId: true, kind: true, timeLimit: true },
        },
      },
    });

    if (!attempt) {
      return attemptNotInProgress(attemptId, id, reply);
    }

    // Completed after the deadline + grace: the attempt is closed as TIMED_OUT with the answers it has
    // (the result is still returned). Within the grace it completes normally.
    const late = pastDeadline(attempt.startedAt, attempt.quiz.timeLimit);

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

    const completedAt = late
      ? new Date(attempt.startedAt.getTime() + attempt.quiz.timeLimit! * 60_000)
      : new Date();
    const timeSpentSec = Math.round((completedAt.getTime() - attempt.startedAt.getTime()) / 1000);

    const updatedAttempt = await server.prisma.quizAttempt.update({
      where: { id: attemptId },
      data: {
        status: late ? 'TIMED_OUT' : hasManualGrading ? 'COMPLETED' : 'GRADED',
        score: hasManualGrading ? null : score,
        totalPoints,
        maxPoints,
        completedAt,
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
                // Module trainer: the lesson a question comes from (results show where mistakes cluster)
                sourceLessonId: true,
                sourceLesson: { select: { id: true, titleAz: true, titleRu: true, titleEn: true } },
              },
            },
          },
        },
      },
    });

    logServerEvent(server.prisma, request, {
      type: 'quiz_complete', courseId: attempt.quiz.courseId, quizId: attempt.quizId,
      meta: { attemptId, score: hasManualGrading ? 'pending' : score, timeSpentSec, ...(late ? { timedOut: true } : {}) },
    });

    // Daily goal / streak
    await recordStudySafe(server.prisma, id, { quizzes: 1 }, request.log);

    // Award XP for completing quiz (not for an attempt that ran out of time, like an auto-closed one)
    if (!late) awardXP(id, 20, 'quiz_completed', attempt.quizId).catch(() => {});
    // Bonus XP for high score (≥90%)
    if (!late && !hasManualGrading && score >= 90) {
      awardXP(id, 30, 'quiz_high_score', attempt.quizId).catch(() => {});
    }

    // Self-paced group: a passed lesson quiz may unlock the next lesson / the module exam
    const selfPaced = await advanceSelfPaced(server.prisma, id, attempt.quiz.courseId).catch((err) => {
      request.log.warn({ err }, 'self-paced advance failed');
      return null;
    });

    // Notify teacher if there are open-ended questions to grade (not for self-paced students)
    if (hasManualGrading && attempt.quiz.teacherId && !selfPaced) {
      const student = await server.prisma.student.findUnique({
        where: { id },
        select: { name: true },
      });
      await notify(server.prisma, {
        recipients: [{ userId: attempt.quiz.teacherId, userType: 'teacher' }],
        type: 'NEW_QUIZ',
        title: 'Quiz Needs Grading',
        message: `${student?.name || 'A student'} completed "${attempt.quiz.title}" — has open-ended answers to grade`,
        link: `/lms/teacher/courses/${attempt.quiz.courseId}/quizzes`,
        inApp: {
          key: 'QUIZ_NEEDS_GRADING',
          params: { student: student?.name || { az: 'Tələbə', ru: 'Студент', en: 'A student' }, title: attempt.quiz.title },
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
      timedOut: late,
      passed: passMark(attempt.quiz) ? score >= passMark(attempt.quiz)! : null,
    };

    // Include correct answers if showResults is true
    if (attempt.quiz.showResults) {
      result.answers = updatedAttempt.answers;
    }

    return reply.send({ success: true, data: result });
  });

  // GET /student/:quizId/attempts — my attempts of a quiz (history screen of the app; no answers)
  server.get('/student/:quizId/attempts', { preHandler: [studentAuth] }, async (request, reply) => {
    const { id } = request.user;
    const { quizId } = request.params as { quizId: string };
    const quiz = await server.prisma.quiz.findFirst({
      where: { id: quizId, isActive: true, isPublished: true },
      select: { id: true, courseId: true, kind: true, category: true, lessonId: true, title: true, maxAttempts: true, passingScore: true },
    });
    if (!quiz) return reply.status(404).send({ success: false, message: 'Quiz not found' });
    const enrollment = await server.prisma.studentCourse.findUnique({
      where: { studentId_courseId: { studentId: id, courseId: quiz.courseId } },
      select: { courseId: true },
    });
    if (!enrollment) return reply.status(403).send({ success: false, message: 'Not enrolled in this course' });
    if (!quizOpen(quiz, await studentAccess(server.prisma, id, quiz.courseId))) {
      return reply.status(403).send({ success: false, locked: true, message: 'This quiz is not open for your group yet' });
    }
    const attempts = await server.prisma.quizAttempt.findMany({
      where: { quizId, studentId: id },
      orderBy: { startedAt: 'desc' },
      select: { id: true, score: true, status: true, startedAt: true, completedAt: true, timeSpentSec: true },
    });
    return reply.send({
      success: true,
      data: { quiz: { id: quiz.id, title: quiz.title, maxAttempts: quiz.maxAttempts, passingScore: quiz.passingScore }, attempts },
    });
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
            question: { include: { sourceLesson: { select: { id: true, titleAz: true, titleRu: true, titleEn: true } } } },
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

  // GET /student/practice/courses — how many practice tests each of my courses has (the board pre-selects a
  // course that has tests). Counts the same tests the per-course board lists: a test tied to a lesson that
  // is not open for the student's group is not counted; a locked module trainer is (the board shows it).
  server.get('/student/practice/courses', { preHandler: [studentAuth] }, async (request, reply) => {
    const { id } = request.user;
    const enrollments = await server.prisma.studentCourse.findMany({
      where: { studentId: id },
      select: { courseId: true },
    });
    const courseIds = enrollments.map((e) => e.courseId);
    if (courseIds.length === 0) return reply.send({ success: true, data: [] });

    const quizzes = await server.prisma.quiz.findMany({
      where: { courseId: { in: courseIds }, kind: 'PRACTICE', isActive: true, isPublished: true },
      select: { courseId: true, lessonId: true },
    });
    const withLesson = [...new Set(quizzes.filter((q) => q.lessonId).map((q) => q.courseId))];
    const accessMap = await studentAccessMap(server.prisma, id, withLesson);
    const counts = new Map<string, number>(courseIds.map((cid) => [cid, 0]));
    for (const q of quizzes) {
      if (q.lessonId && !accessMap.get(q.courseId)!.openIds.has(q.lessonId)) continue;
      counts.set(q.courseId, (counts.get(q.courseId) || 0) + 1);
    }
    return reply.send({ success: true, data: [...counts].map(([courseId, count]) => ({ courseId, count })) });
  });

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

    // Module trainers count only questions of lessons opened for the student's group
    const access = await studentAccess(server.prisma, id, courseId);
    const trainerIds = quizzes.filter((q) => isTrainer(q)).map((q) => q.id);
    const trainerQs = trainerIds.length ? await server.prisma.quizQuestion.findMany({
      where: { quizId: { in: trainerIds } },
      select: { quizId: true, sourceLessonId: true },
    }) : [];
    const allowedCount = new Map<string, number>();
    for (const tq of trainerQs) {
      if (trainerQuestionAllowed(tq, access)) allowedCount.set(tq.quizId, (allowedCount.get(tq.quizId) || 0) + 1);
    }

    const categories: Record<string, any[]> = Object.fromEntries(PRACTICE_CATEGORIES.map((c) => [c, []]));
    for (const q of quizzes) {
      if (q.lessonId && !access.openIds.has(q.lessonId)) continue;
      const stats = studentQuizStats(q, q.attempts);
      const bank = isTrainer(q) ? (allowedCount.get(q.id) || 0) : q._count.questions;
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
        locked: bank === 0 || !quizOpen(q, access),
        fullBankSize: q._count.questions,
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

    // Test accounts are hidden from the rating; a test student still sees their own row
    const enrollments = await server.prisma.studentCourse.findMany({
      where: {
        courseId, status: 'ACTIVE',
        student: { isActive: true, ...(type === 'student' ? { OR: [{ isTest: false }, { id }] } : { isTest: false }) },
      },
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
