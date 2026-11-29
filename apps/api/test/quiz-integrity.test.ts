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
