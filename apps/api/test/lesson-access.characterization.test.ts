import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  App, buildTestApp, resetDb, createStudent, createCourse, enroll, openLessonsForUngrouped, bearer,
} from './helpers';
import { studentAccess, courseProgressMap } from '../src/utils/lesson-access.js';
import { openLessonsByStudent } from '../src/utils/course-events.js';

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
  it('a student without a group: no group, every lesson listed closed, no default group is created', async () => {
    const { st, course, lessons } = await setup();
    const access = await studentAccess(app.prisma, st.id, course.id);
    expect(access.groupId).toBeNull();
    expect(access.noGroup).toBe(true);
    expect(access.ordered.map((r) => r.lessonId)).toEqual(lessons.map((l) => l.id));
    expect(access.ordered.every((r) => !r.open)).toBe(true);
    expect(access.openIds.size).toBe(0);
    expect(access.openQuizIds.size).toBe(0);
    expect(await app.prisma.group.count()).toBe(0);
  });

  it('a student without a group sees nothing gated even when lessons/exams are open for every real group', async () => {
    const { st, course, lessons } = await setup();
    const other = await createStudent(app.prisma);
    const g = await app.prisma.group.create({ data: { courseId: course.id, name: 'A' } });
    await enroll(app.prisma, other.id, course.id, g.id);
    await app.prisma.groupLesson.createMany({ data: lessons.map((l, i) => ({ groupId: g.id, lessonId: l.id, position: i + 1, openedAt: new Date() })) });
    const exam = await app.prisma.quiz.create({ data: { courseId: course.id, title: 'Exam', kind: 'EXAM', isPublished: true } });
    await app.prisma.groupQuizAccess.create({ data: { groupId: g.id, quizId: exam.id, openedAt: new Date() } });

    const mine = await studentAccess(app.prisma, st.id, course.id);
    expect(mine.openIds.size).toBe(0);
    expect(mine.openQuizIds.size).toBe(0);
    const grouped = await studentAccess(app.prisma, other.id, course.id);
    expect(grouped.groupId).toBe(g.id);
    expect(grouped.noGroup).toBe(false);
    expect(grouped.openIds).toEqual(new Set(lessons.map((l) => l.id)));
    expect(grouped.openQuizIds).toEqual(new Set([exam.id]));

    const progress = await courseProgressMap(app.prisma, course.id, [st.id, other.id]);
    expect(progress.get(st.id)).toMatchObject({ groupId: null, open: 0, percentage: 0, total: 3 });
    expect(progress.get(other.id)).toMatchObject({ groupId: g.id, open: 3 });
    const byStudent = await openLessonsByStudent(app.prisma, course.id, [st.id, other.id]);
    expect(byStudent.get(st.id)!.size).toBe(0);
    expect(byStudent.get(other.id)!.size).toBe(3);
  });

  it('a legacy default group row (isDefault) is ignored: its members are treated as without a group', async () => {
    const { st, course, lessons } = await setup();
    const legacy = await app.prisma.group.create({ data: { id: `default-${course.id}`, courseId: course.id, name: 'legacy', isDefault: true } });
    await app.prisma.studentCourse.update({ where: { studentId_courseId: { studentId: st.id, courseId: course.id } }, data: { groupId: legacy.id } });
    await app.prisma.groupLesson.create({ data: { groupId: legacy.id, lessonId: lessons[0].id, position: 1, openedAt: new Date() } });
    const access = await studentAccess(app.prisma, st.id, course.id);
    expect(access.noGroup).toBe(true);
    expect(access.openIds.size).toBe(0);
  });

  it('opened lessons of the group are open, unpublished lessons are hidden', async () => {
    const { st, course, lessons } = await setup();
    await app.prisma.lesson.update({ where: { id: lessons[2].id }, data: { isPublished: false } });
    await openLessonsForUngrouped(app.prisma, course.id, [lessons[0].id, lessons[2].id]);
    const access = await studentAccess(app.prisma, st.id, course.id);
    expect([...access.openIds]).toEqual([lessons[0].id]);
    expect(access.ordered.map((r) => r.lessonId)).toEqual([lessons[0].id, lessons[1].id]);
  });

  it('a test student (without a group) sees every published lesson and every exam', async () => {
    const st = await createStudent(app.prisma, { isTest: true });
    const { course, lessons } = await createCourse(app.prisma, { lessons: 2 });
    await enroll(app.prisma, st.id, course.id);
    const exam = await app.prisma.quiz.create({ data: { courseId: course.id, title: 'Exam', kind: 'EXAM', isPublished: true } });
    const access = await studentAccess(app.prisma, st.id, course.id);
    expect(access.noGroup).toBe(false);
    expect(access.openIds).toEqual(new Set(lessons.map((l) => l.id)));
    expect(access.openQuizIds).toEqual(new Set([exam.id]));
    const res = await app.inject({ method: 'GET', url: `/api/student/courses/${course.id}/lessons/${lessons[0].id}`, headers: bearer(app, st.id, 'student') });
    expect(res.statusCode).toBe(200);
  });
});

describe('GET /api/student/courses/:courseId (course page)', () => {
  it('without a group: noGroup = true, every lesson locked', async () => {
    const { course, h } = await setup();
    const res = await app.inject({ method: 'GET', url: `/api/student/courses/${course.id}`, headers: h });
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.noGroup).toBe(true);
    expect(data.openLessons).toBe(0);
    expect(data.lessons.every((l: { locked: boolean }) => l.locked)).toBe(true);
    const list = await app.inject({ method: 'GET', url: '/api/student/courses', headers: h });
    expect(list.json().data[0].noGroup).toBe(true);
  });

  it('in a group: noGroup = false, opened lessons unlocked', async () => {
    const { course, lessons, h } = await setup();
    await openLessonsForUngrouped(app.prisma, course.id, [lessons[0].id]);
    const data = (await app.inject({ method: 'GET', url: `/api/student/courses/${course.id}`, headers: h })).json().data;
    expect(data.noGroup).toBe(false);
    expect(data.openLessons).toBe(1);
    expect(data.lessons[0].locked).toBe(false);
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
    await openLessonsForUngrouped(app.prisma, course.id, [lessons[0].id, lessons[1].id]);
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
    await openLessonsForUngrouped(app.prisma, course.id, [lessons[0].id, lessons[1].id]);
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
