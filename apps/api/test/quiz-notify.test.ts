import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, buildTestApp, resetDb, createStudent, createAdmin, createCourse, enroll, bearer, openLessonsForDefaultGroup } from './helpers';

// QA: NEW_QUIZ must not reveal the title of a quiz whose lesson is still closed for the student's group.

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); });

async function setup(quizData: Record<string, unknown>) {
  const admin = await createAdmin(app.prisma);
  const { course, lessons } = await createCourse(app.prisma, { lessons: 1 });
  const open = await createStudent(app.prisma);   // default group — lesson opened below
  const closed = await createStudent(app.prisma); // own group — lesson never opened
  const group = await app.prisma.group.create({ data: { courseId: course.id, name: 'Closed group' } });
  await enroll(app.prisma, open.id, course.id);
  await enroll(app.prisma, closed.id, course.id, group.id);
  await openLessonsForDefaultGroup(app.prisma, course.id, [lessons[0].id]);
  const quiz = await app.prisma.quiz.create({ data: { courseId: course.id, title: 'Secret quiz', isPublished: false, ...quizData } });
  await app.prisma.quizQuestion.create({ data: { quizId: quiz.id, type: 'TRUE_FALSE', question: '?', correctAnswer: ['true'] } });
  const publish = (extra: Record<string, unknown> = {}) => app.inject({
    method: 'PUT', url: `/api/quizzes/courses/${course.id}/${quiz.id}`,
    headers: bearer(app, admin.id, 'admin', 'ADMIN'), payload: { isPublished: true, ...extra },
  });
  return { course, lessons, open, closed, quiz, publish };
}
const quizNotes = (userId: string) => app.prisma.notification.findMany({ where: { userId, type: 'NEW_QUIZ' } });

describe('NEW_QUIZ on publish', () => {
  it('lesson quiz: only students whose lesson is open are notified', async () => {
    const { lessons, open, closed, publish } = await setup({});
    const res = await publish({ lessonId: lessons[0].id });
    expect(res.statusCode).toBe(200);
    expect(await quizNotes(open.id)).toHaveLength(1);
    expect(await quizNotes(closed.id)).toHaveLength(0);
  });

  it('lesson set earlier (not in the publish request) is respected too', async () => {
    const { lessons, open, closed, publish } = await setup({});
    await app.prisma.quiz.updateMany({ data: { lessonId: lessons[0].id } });
    expect((await publish()).statusCode).toBe(200);
    expect(await quizNotes(open.id)).toHaveLength(1);
    expect(await quizNotes(closed.id)).toHaveLength(0);
  });

  it('quiz without a lesson: everyone enrolled is notified (unchanged)', async () => {
    const { open, closed, publish } = await setup({});
    expect((await publish()).statusCode).toBe(200);
    expect(await quizNotes(open.id)).toHaveLength(1);
    expect(await quizNotes(closed.id)).toHaveLength(1);
  });

  it('re-publishing an already published quiz notifies nobody again', async () => {
    const { lessons, open, publish } = await setup({});
    await publish({ lessonId: lessons[0].id });
    await publish();
    expect(await quizNotes(open.id)).toHaveLength(1);
  });
});
