import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, buildTestApp, resetDb, createStudent, createCourse, enroll, bearer, openLessonsForDefaultGroup } from './helpers';

// Review-14: GET /api/quizzes/student/:quizId/attempts

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); });

async function setup(opts: { lesson?: boolean } = {}) {
  const st = await createStudent(app.prisma);
  const other = await createStudent(app.prisma);
  const { course, lessons } = await createCourse(app.prisma, { lessons: 1 });
  await enroll(app.prisma, st.id, course.id);
  await enroll(app.prisma, other.id, course.id);
  const quiz = await app.prisma.quiz.create({
    data: { courseId: course.id, title: 'Q1', isPublished: true, maxAttempts: 3, passingScore: 60, ...(opts.lesson ? { lessonId: lessons[0].id } : {}) },
  });
  return { st, other, course, lessons, quiz };
}
const get = (quizId: string, studentId: string) =>
  app.inject({ method: 'GET', url: `/api/quizzes/student/${quizId}/attempts`, headers: bearer(app, studentId, 'student') });

describe('GET /api/quizzes/student/:quizId/attempts', () => {
  it('own attempts only, newest first, without answers', async () => {
    const { st, other, quiz } = await setup();
    const t0 = Date.now();
    await app.prisma.quizAttempt.create({ data: { quizId: quiz.id, studentId: st.id, score: 50, status: 'COMPLETED', startedAt: new Date(t0 - 7200_000), completedAt: new Date(t0 - 7000_000), timeSpentSec: 200 } });
    await app.prisma.quizAttempt.create({ data: { quizId: quiz.id, studentId: st.id, score: 90, status: 'COMPLETED', startedAt: new Date(t0 - 3600_000), completedAt: new Date(t0 - 3500_000), timeSpentSec: 100 } });
    await app.prisma.quizAttempt.create({ data: { quizId: quiz.id, studentId: other.id, score: 10, status: 'COMPLETED' } });
    const res = await get(quiz.id, st.id);
    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(d.quiz).toEqual({ id: quiz.id, title: 'Q1', maxAttempts: 3, passingScore: 60 });
    expect(d.attempts.map((a: { score: number }) => a.score)).toEqual([90, 50]);
    expect(Object.keys(d.attempts[0]).sort()).toEqual(['completedAt', 'id', 'score', 'startedAt', 'status', 'timeSpentSec']);
  });

  it('no attempts → empty list', async () => {
    const { st, quiz } = await setup();
    expect((await get(quiz.id, st.id)).json().data.attempts).toEqual([]);
  });

  it('quiz of a course the student is not in → 403; unknown / unpublished → 404', async () => {
    const { quiz } = await setup();
    const outsider = await createStudent(app.prisma);
    expect((await get(quiz.id, outsider.id)).statusCode).toBe(403);
    expect((await get('nope', outsider.id)).statusCode).toBe(404);
    await app.prisma.quiz.update({ where: { id: quiz.id }, data: { isPublished: false } });
    expect((await get(quiz.id, outsider.id)).statusCode).toBe(404);
  });

  it('quiz of a lesson not open for the group → 403 locked; opened → 200', async () => {
    const { st, course, lessons, quiz } = await setup({ lesson: true });
    const locked = await get(quiz.id, st.id);
    expect(locked.statusCode).toBe(403);
    expect(locked.json().locked).toBe(true);
    await openLessonsForDefaultGroup(app.prisma, course.id, [lessons[0].id]);
    expect((await get(quiz.id, st.id)).statusCode).toBe(200);
  });

  it('401 without a token, 403 for a teacher', async () => {
    const { quiz } = await setup();
    expect((await app.inject({ method: 'GET', url: `/api/quizzes/student/${quiz.id}/attempts` })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: `/api/quizzes/student/${quiz.id}/attempts`, headers: bearer(app, 'x', 'teacher') })).statusCode).toBe(403);
  });
});
