import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  App, buildTestApp, resetDb, createStudent, createCourse, enroll, openLessonsForDefaultGroup, bearer,
} from './helpers';
import { studentAccess, defaultGroupId } from '../src/utils/lesson-access.js';

// Characterization: lesson access per group (utils/lesson-access.ts → studentAccess) as seen
// through GET /api/student/courses/:courseId/lessons/:lessonId and the progress endpoint.

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); });

async function setup() {
  const st = await createStudent(app.prisma);
  const { course, lessons } = await createCourse(app.prisma, { lessons: 3 });
  await enroll(app.prisma, st.id, course.id);
  return { st, course, lessons, h: bearer(app, st.id, 'student') };
}

describe('studentAccess()', () => {
  it('lazily creates the default group with every lesson closed', async () => {
    const { st, course, lessons } = await setup();
    const access = await studentAccess(app.prisma, st.id, course.id);
    expect(access.groupId).toBe(defaultGroupId(course.id));
    expect(access.ordered.map((r) => r.lessonId)).toEqual(lessons.map((l) => l.id));
    expect(access.openIds.size).toBe(0);
  });

  it('opened lessons of the group are open, unpublished lessons are hidden', async () => {
    const { st, course, lessons } = await setup();
    await app.prisma.lesson.update({ where: { id: lessons[2].id }, data: { isPublished: false } });
    await openLessonsForDefaultGroup(app.prisma, course.id, [lessons[0].id, lessons[2].id]);
    const access = await studentAccess(app.prisma, st.id, course.id);
    expect([...access.openIds]).toEqual([lessons[0].id]);
    expect(access.ordered.map((r) => r.lessonId)).toEqual([lessons[0].id, lessons[1].id]);
  });

  it('a test student sees every published lesson', async () => {
    const st = await createStudent(app.prisma, { isTest: true });
    const { course, lessons } = await createCourse(app.prisma, { lessons: 2 });
    await enroll(app.prisma, st.id, course.id);
    const access = await studentAccess(app.prisma, st.id, course.id);
    expect(access.openIds).toEqual(new Set(lessons.map((l) => l.id)));
  });
});

describe('GET /api/student/courses/:courseId/lessons/:lessonId', () => {
  it('locked lesson → 403 { locked: true } without content', async () => {
    const { course, lessons, h } = await setup();
    const res = await app.inject({ method: 'GET', url: `/api/student/courses/${course.id}/lessons/${lessons[0].id}`, headers: h });
    expect(res.statusCode).toBe(403);
    const body = res.json();
    expect(body).toMatchObject({ success: false, locked: true });
    expect(body.data).toBeUndefined();
  });

  it('opened lesson → 200 with navigation inside the opened lessons', async () => {
    const { course, lessons, h } = await setup();
    await openLessonsForDefaultGroup(app.prisma, course.id, [lessons[0].id, lessons[1].id]);
    const res = await app.inject({ method: 'GET', url: `/api/student/courses/${course.id}/lessons/${lessons[0].id}`, headers: h });
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.id).toBe(lessons[0].id);
    expect(data.teacherGuide).toBeUndefined();
    expect(data.progress.status).toBe('NOT_STARTED');
    expect(data.navigation).toMatchObject({ prev: null, next: { id: lessons[1].id }, total: 3, current: 1 });
  });

  it('unpublished or unknown lesson → 404', async () => {
    const { course, h } = await setup();
    const res = await app.inject({ method: 'GET', url: `/api/student/courses/${course.id}/lessons/nope`, headers: h });
    expect(res.statusCode).toBe(404);
  });

  it('not enrolled → 403', async () => {
    const { lessons } = await setup();
    const other = await createCourse(app.prisma, { lessons: 1 });
    const st2 = await createStudent(app.prisma);
    const res = await app.inject({
      method: 'GET', url: `/api/student/courses/${other.course.id}/lessons/${lessons[0].id}`, headers: bearer(app, st2.id, 'student'),
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().message).toBe('Not enrolled in this course');
  });

  it('401 without a token, 403 for a non-student', async () => {
    const { course, lessons } = await setup();
    const url = `/api/student/courses/${course.id}/lessons/${lessons[0].id}`;
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url, headers: bearer(app, 'x', 'teacher') })).statusCode).toBe(403);
  });
});

describe('POST /api/student/courses/:courseId/lessons/:lessonId/progress', () => {
  it('locked lesson → 403, no progress row', async () => {
    const { st, course, lessons, h } = await setup();
    const res = await app.inject({
      method: 'POST', url: `/api/student/courses/${course.id}/lessons/${lessons[0].id}/progress`, headers: h, payload: { status: 'COMPLETED' },
    });
    expect(res.statusCode).toBe(403);
    expect(await app.prisma.lessonProgress.count({ where: { studentId: st.id } })).toBe(0);
  });

  it('opened lesson: COMPLETED updates lesson and course progress (completed / opened)', async () => {
    const { st, course, lessons, h } = await setup();
    await openLessonsForDefaultGroup(app.prisma, course.id, [lessons[0].id, lessons[1].id]);
    const res = await app.inject({
      method: 'POST', url: `/api/student/courses/${course.id}/lessons/${lessons[0].id}/progress`, headers: h, payload: { status: 'COMPLETED' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.progress.status).toBe('COMPLETED');
    expect(res.json().data.coursePercentage).toBe(50);
    const cp = await app.prisma.courseProgress.findUnique({ where: { studentId_courseId: { studentId: st.id, courseId: course.id } } });
    expect(cp?.percentage).toBe(50);
  });

  it('lesson of another course → 404', async () => {
    const { course, h } = await setup();
    const other = await createCourse(app.prisma, { lessons: 1 });
    const res = await app.inject({
      method: 'POST', url: `/api/student/courses/${course.id}/lessons/${other.lessons[0].id}/progress`, headers: h, payload: { status: 'COMPLETED' },
    });
    expect(res.statusCode).toBe(404);
  });
});
