import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, buildTestApp, resetDb, createStudent, createCourse, enroll, bearer } from './helpers';

// QA: correctness must not leak while an attempt is open; the time limit is enforced on the server.

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); });

const OPTS = [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }];

async function setup(quizData: Record<string, unknown> = {}) {
  const st = await createStudent(app.prisma);
  const { course } = await createCourse(app.prisma);
  await enroll(app.prisma, st.id, course.id);
  const quiz = await app.prisma.quiz.create({
    data: { courseId: course.id, title: 'Q', isPublished: true, maxAttempts: 0, showResults: true, ...quizData },
  });
  const q1 = await app.prisma.quizQuestion.create({
    data: { quizId: quiz.id, type: 'MULTIPLE_CHOICE', question: '1?', options: OPTS, correctAnswer: ['a'], points: 1, order: 0 },
  });
  const q2 = await app.prisma.quizQuestion.create({
    data: { quizId: quiz.id, type: 'MULTIPLE_CHOICE', question: '2?', options: OPTS, correctAnswer: ['b'], points: 1, order: 1 },
  });
  return { st, course, quiz, q1, q2 };
}

const h = (studentId: string) => bearer(app, studentId, 'student');
const start = (courseId: string, quizId: string, studentId: string) =>
  app.inject({ method: 'POST', url: `/api/quizzes/student/courses/${courseId}/${quizId}/start`, headers: h(studentId) });
const answer = (attemptId: string, studentId: string, questionId: string, ans: string[]) =>
  app.inject({ method: 'POST', url: `/api/quizzes/student/attempts/${attemptId}/answer`, headers: h(studentId), payload: { questionId, answer: ans } });
const complete = (attemptId: string, studentId: string) =>
  app.inject({ method: 'POST', url: `/api/quizzes/student/attempts/${attemptId}/complete`, headers: h(studentId), payload: {} });

describe('no correctness while the attempt is in progress', () => {
  it('answer response has no isCorrect / pointsEarned (right or wrong answer)', async () => {
    const { st, course, quiz, q1, q2 } = await setup();
    const attemptId = (await start(course.id, quiz.id, st.id)).json().data.attempt.id;
    const right = await answer(attemptId, st.id, q1.id, ['a']);
    const wrong = await answer(attemptId, st.id, q2.id, ['a']);
    for (const res of [right, wrong]) {
      expect(res.statusCode).toBe(200);
      const d = res.json().data;
      expect(Object.keys(d).sort()).toEqual(['answer', 'attemptId', 'createdAt', 'id', 'questionId']);
    }
    // grading still happens on the server (state check)
    const stored = await app.prisma.quizAnswer.findMany({ where: { attemptId }, orderBy: { createdAt: 'asc' } });
    expect(stored.map((a) => a.isCorrect).sort()).toEqual([false, true]);
  });

  it('resume (start again) returns saved answers without correctness', async () => {
    const { st, course, quiz, q1 } = await setup();
    const attemptId = (await start(course.id, quiz.id, st.id)).json().data.attempt.id;
    await answer(attemptId, st.id, q1.id, ['a']);
    const resumed = await start(course.id, quiz.id, st.id);
    expect(resumed.statusCode).toBe(200);
    const att = resumed.json().data.attempt;
    expect(att.id).toBe(attemptId);
    expect(att.answers).toHaveLength(1);
    expect(att.answers[0]).toMatchObject({ questionId: q1.id, answer: ['a'] });
    expect(att.answers[0]).not.toHaveProperty('isCorrect');
    expect(att.answers[0]).not.toHaveProperty('pointsEarned');
  });

  it('after completion the results still show correctness (showResults: true)', async () => {
    const { st, course, quiz, q1, q2 } = await setup();
    const attemptId = (await start(course.id, quiz.id, st.id)).json().data.attempt.id;
    await answer(attemptId, st.id, q1.id, ['a']);
    await answer(attemptId, st.id, q2.id, ['a']);
    const done = await complete(attemptId, st.id);
    expect(done.statusCode).toBe(200);
    expect(done.json().data.score).toBe(50);
    expect(done.json().data.answers.map((a: { isCorrect: boolean }) => a.isCorrect).sort()).toEqual([false, true]);
    const results = await app.inject({ method: 'GET', url: `/api/quizzes/student/attempts/${attemptId}/results`, headers: h(st.id) });
    expect(results.statusCode).toBe(200);
    expect(results.json().data.answers[0].question.correctAnswer).toBeDefined();
  });

  it('showResults: false → complete has no answers list, results hide correct answers', async () => {
    const { st, course, quiz, q1 } = await setup({ showResults: false });
    const attemptId = (await start(course.id, quiz.id, st.id)).json().data.attempt.id;
    await answer(attemptId, st.id, q1.id, ['a']);
    const done = await complete(attemptId, st.id);
    expect(done.json().data.answers).toBeUndefined();
    const results = await app.inject({ method: 'GET', url: `/api/quizzes/student/attempts/${attemptId}/results`, headers: h(st.id) });
    expect(results.json().data.answers[0].question.correctAnswer).toBeUndefined();
  });

  it('answer to a finished attempt → 404', async () => {
    const { st, course, quiz, q1 } = await setup();
    const attemptId = (await start(course.id, quiz.id, st.id)).json().data.attempt.id;
    await complete(attemptId, st.id);
    expect((await answer(attemptId, st.id, q1.id, ['a'])).statusCode).toBe(404);
  });
});

describe('time limit (deadline + 30 s grace)', () => {
  /** Starts an attempt of a 10-minute quiz and moves its start `agoSec` seconds into the past. */
  async function startedAgo(agoSec: number) {
    const ctx = await setup({ timeLimit: 10 });
    const attemptId = (await start(ctx.course.id, ctx.quiz.id, ctx.st.id)).json().data.attempt.id as string;
    await app.prisma.quizAttempt.update({ where: { id: attemptId }, data: { startedAt: new Date(Date.now() - agoSec * 1000) } });
    return { ...ctx, attemptId };
  }

  it('answer and complete within the grace (deadline + 20 s) are accepted, attempt GRADED', async () => {
    const { st, q1, attemptId } = await startedAgo(600 + 20);
    expect((await answer(attemptId, st.id, q1.id, ['a'])).statusCode).toBe(200);
    const done = await complete(attemptId, st.id);
    expect(done.statusCode).toBe(200);
    expect(done.json().data.timedOut).toBe(false);
    const row = await app.prisma.quizAttempt.findUniqueOrThrow({ where: { id: attemptId } });
    expect(row.status).toBe('GRADED');
    expect(row.score).toBe(50);
  });

  it('answer after deadline + grace → 400 TIME_EXPIRED, attempt closed TIMED_OUT, answer not stored', async () => {
    const { st, q1, q2, attemptId } = await startedAgo(30);
    await answer(attemptId, st.id, q1.id, ['a']);
    await app.prisma.quizAttempt.update({ where: { id: attemptId }, data: { startedAt: new Date(Date.now() - 631_000) } });
    const late = await answer(attemptId, st.id, q2.id, ['b']);
    expect(late.statusCode).toBe(400);
    expect(late.json().code).toBe('TIME_EXPIRED');
    const row = await app.prisma.quizAttempt.findUniqueOrThrow({ where: { id: attemptId }, include: { answers: true } });
    expect(row.status).toBe('TIMED_OUT');
    expect(row.answers.map((a) => a.questionId)).toEqual([q1.id]);
    expect(row.score).toBe(50);
    expect(row.timeSpentSec).toBe(600);
    // later answers and complete of the closed attempt also say TIME_EXPIRED
    expect((await answer(attemptId, st.id, q2.id, ['b'])).json().code).toBe('TIME_EXPIRED');
    const c = await complete(attemptId, st.id);
    expect(c.statusCode).toBe(400);
    expect(c.json().code).toBe('TIME_EXPIRED');
  });

  it('complete after deadline + grace → 200 with timedOut, status TIMED_OUT, completedAt = deadline, no XP', async () => {
    const { st, q1, attemptId } = await startedAgo(30);
    await answer(attemptId, st.id, q1.id, ['a']);
    const startedAt = new Date(Date.now() - 700_000);
    await app.prisma.quizAttempt.update({ where: { id: attemptId }, data: { startedAt } });
    const done = await complete(attemptId, st.id);
    expect(done.statusCode).toBe(200);
    expect(done.json().data.timedOut).toBe(true);
    expect(done.json().data.score).toBe(50);
    const row = await app.prisma.quizAttempt.findUniqueOrThrow({ where: { id: attemptId } });
    expect(row.status).toBe('TIMED_OUT');
    expect(row.completedAt!.getTime()).toBe(startedAt.getTime() + 600_000);
    expect(row.timeSpentSec).toBe(600);
    await new Promise((r) => setTimeout(r, 100));
    expect((await app.prisma.student.findUniqueOrThrow({ where: { id: st.id } })).xpTotal).toBe(0);
  });

  it('no time limit → late answers are fine', async () => {
    const ctx = await setup();
    const attemptId = (await start(ctx.course.id, ctx.quiz.id, ctx.st.id)).json().data.attempt.id;
    await app.prisma.quizAttempt.update({ where: { id: attemptId }, data: { startedAt: new Date(Date.now() - 86_400_000) } });
    expect((await answer(attemptId, ctx.st.id, ctx.q1.id, ['a'])).statusCode).toBe(200);
    expect((await complete(attemptId, ctx.st.id)).json().data.attempt.status).toBe('GRADED');
  });

  it('unknown attempt → 404 ATTEMPT_NOT_IN_PROGRESS', async () => {
    const { st, q1 } = await setup();
    const res = await answer('nope', st.id, q1.id, ['a']);
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('ATTEMPT_NOT_IN_PROGRESS');
  });
});
