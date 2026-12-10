import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  App, buildTestApp, resetDb, createStudent, createTeacher, createCourse, enroll, bearer, openLessonsForUngrouped,
} from './helpers';
import { installFakePush, flushPushes, FakePush } from './push-fake';
import { runAssignmentDueJob } from '../src/utils/course-events.js';

// M1-06: lesson opened for a group → COURSE_UPDATE; assignment due in 24 h → ASSIGNMENT_DUE (idempotent job).

let app: App;
let push: FakePush;
beforeAll(async () => { app = await buildTestApp(); push = installFakePush(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); push.reset(); });

const notes = (userId: string, type = 'COURSE_UPDATE' as const) => app.prisma.notification.findMany({ where: { userId, type } });

async function courseWithGroups() {
  const teacher = await createTeacher(app.prisma);
  const { course, lessons } = await createCourse(app.prisma, { lessons: 3, teacherId: teacher.id });
  const main = await app.prisma.group.create({ data: { courseId: course.id, name: 'Main' } });
  const group = await app.prisma.group.create({ data: { courseId: course.id, name: 'Group A' } });
  const inMain = await createStudent(app.prisma);
  const inGroup = await createStudent(app.prisma);
  const ungrouped = await createStudent(app.prisma);
  const tester = await createStudent(app.prisma, { isTest: true });
  const dropped = await createStudent(app.prisma);
  await enroll(app.prisma, inMain.id, course.id, main.id);
  await enroll(app.prisma, inGroup.id, course.id, group.id);
  await enroll(app.prisma, ungrouped.id, course.id);
  await enroll(app.prisma, tester.id, course.id, main.id);
  await app.prisma.studentCourse.create({ data: { studentId: dropped.id, courseId: course.id, status: 'DROPPED', groupId: main.id } });
  await app.prisma.deviceToken.create({ data: { userId: inMain.id, userType: 'student', token: 'ExponentPushToken[def]', platform: 'ios', locale: 'ru' } });
  await app.prisma.deviceToken.create({ data: { userId: ungrouped.id, userType: 'student', token: 'ExponentPushToken[nog]', platform: 'ios', locale: 'ru' } });
  return { teacher, course, lessons, main, group, inMain, inGroup, ungrouped, tester, dropped, h: bearer(app, teacher.id, 'teacher') };
}

const open = (h: Record<string, string>, courseId: string, groupId: string, payload: object) =>
  app.inject({ method: 'POST', url: `/api/teacher/courses/${courseId}/lesson-groups/${groupId}/open`, headers: h, payload });

describe('lesson opened for a group → COURSE_UPDATE', () => {
  it('a group: only its active real students get it (bell + localized push with the lesson link)', async () => {
    const c = await courseWithGroups();
    const res = await open(c.h, c.course.id, c.main.id, { lessonIds: [c.lessons[0].id] });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.changed).toEqual([c.lessons[0].id]);
    await flushPushes();

    const [n] = await notes(c.inMain.id);
    expect(n).toMatchObject({
      title: 'New Lesson Opened', message: 'Lesson "Lesson 1" is now open',
      link: `/lms/student/courses/${c.course.id}/lessons/${c.lessons[0].id}`,
    });
    expect(await notes(c.inGroup.id)).toHaveLength(0);
    expect(await notes(c.ungrouped.id)).toHaveLength(0);
    expect(push.to('ExponentPushToken[nog]')).toHaveLength(0);
    expect(await notes(c.tester.id)).toHaveLength(0);
    expect(await notes(c.dropped.id)).toHaveLength(0);
    expect(push.to('ExponentPushToken[def]')[0]).toMatchObject({ title: 'Открыт новый урок', body: 'Урок 1' });
    expect(push.to('ExponentPushToken[def]')[0].data).toMatchObject({ type: 'COURSE_UPDATE', link: n.link, notificationId: n.id });

    // the student can now open the lesson the notification points to
    const lesson = await app.inject({ method: 'GET', url: `/api/student/courses/${c.course.id}/lessons/${c.lessons[0].id}`, headers: bearer(app, c.inMain.id, 'student') });
    expect(lesson.statusCode).toBe(200);
  });

  it('a real group: only its students', async () => {
    const c = await courseWithGroups();
    await open(c.h, c.course.id, c.group.id, { lessonIds: [c.lessons[0].id] });
    expect(await notes(c.inGroup.id)).toHaveLength(1);
    expect(await notes(c.inMain.id)).toHaveLength(0);
    expect(await notes(c.ungrouped.id)).toHaveLength(0);
  });

  it('there is no default group: "default" is 404, a student without a group is never notified and sees nothing', async () => {
    const c = await courseWithGroups();
    expect((await open(c.h, c.course.id, 'default', { lessonIds: [c.lessons[0].id] })).statusCode).toBe(404);
    expect((await open(c.h, c.course.id, `default-${c.course.id}`, { lessonIds: [c.lessons[0].id] })).statusCode).toBe(404);
    expect(await app.prisma.group.count({ where: { isDefault: true } })).toBe(0);
    await open(c.h, c.course.id, c.main.id, { lessonIds: [c.lessons[0].id] });
    await open(c.h, c.course.id, c.group.id, { lessonIds: [c.lessons[1].id] });
    expect(await notes(c.ungrouped.id)).toHaveLength(0);
    const lesson = await app.inject({ method: 'GET', url: `/api/student/courses/${c.course.id}/lessons/${c.lessons[0].id}`, headers: bearer(app, c.ungrouped.id, 'student') });
    expect(lesson.statusCode).toBe(403);
    expect(lesson.json()).toMatchObject({ locked: true, noGroup: true });
  });

  it('several lessons at once → one notification linking to the course', async () => {
    const c = await courseWithGroups();
    await open(c.h, c.course.id, c.main.id, { upToLessonId: c.lessons[1].id });
    const n = await notes(c.inMain.id);
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ title: 'New Lessons Opened', link: `/lms/student/courses/${c.course.id}` });
  });

  it('re-opening an already open lesson and opening an unpublished one notify nobody', async () => {
    const c = await courseWithGroups();
    await open(c.h, c.course.id, c.main.id, { lessonIds: [c.lessons[0].id] });
    await open(c.h, c.course.id, c.main.id, { lessonIds: [c.lessons[0].id] });
    await app.prisma.lesson.update({ where: { id: c.lessons[2].id }, data: { isPublished: false } });
    await open(c.h, c.course.id, c.main.id, { lessonIds: [c.lessons[2].id] });
    expect(await notes(c.inMain.id)).toHaveLength(1);
  });

  it('closing lessons sends nothing', async () => {
    const c = await courseWithGroups();
    await openLessonsForUngrouped(app.prisma, c.course.id, [c.lessons[0].id]);
    const res = await app.inject({ method: 'POST', url: `/api/teacher/courses/${c.course.id}/lesson-groups/${c.main.id}/close`, headers: c.h, payload: { all: true } });
    expect(res.statusCode).toBe(200);
    expect(await app.prisma.notification.count()).toBe(0);
  });
});

describe('ASSIGNMENT_DUE job', () => {
  const H = 3600_000;
  async function setup(dueInMs: number, extra: { lessonId?: string } = {}) {
    const teacher = await createTeacher(app.prisma);
    const { course, lessons } = await createCourse(app.prisma, { lessons: 1, teacherId: teacher.id });
    const todo = await createStudent(app.prisma);
    const done = await createStudent(app.prisma);
    const returned = await createStudent(app.prisma);
    for (const s of [todo, done, returned]) await enroll(app.prisma, s.id, course.id);
    const now = new Date();
    const a = await app.prisma.assignment.create({
      data: { courseId: course.id, teacherId: teacher.id, title: 'Essay', dueDate: new Date(now.getTime() + dueInMs), ...extra },
    });
    await app.prisma.assignmentSubmission.create({ data: { assignmentId: a.id, studentId: done.id, status: 'SUBMITTED', submittedAt: now } });
    await app.prisma.assignmentSubmission.create({ data: { assignmentId: a.id, studentId: returned.id, status: 'RETURNED' } });
    await app.prisma.deviceToken.create({ data: { userId: todo.id, userType: 'student', token: 'ExponentPushToken[todo]', platform: 'android', locale: 'en' } });
    return { a, course, lessons, todo, done, returned, now };
  }

  it('due within 24 h: students who have not handed in get it once; restart / second run sends no duplicates', async () => {
    const s = await setup(10 * H);
    expect(await runAssignmentDueJob(app.prisma, s.now)).toBe(2);
    await flushPushes();
    const [n] = await notes(s.todo.id, 'ASSIGNMENT_DUE');
    expect(n).toMatchObject({ title: 'Assignment Due Soon', link: `/lms/student/courses/${s.course.id}/assignments?assignment=${s.a.id}` });
    expect(await notes(s.returned.id, 'ASSIGNMENT_DUE')).toHaveLength(1);
    expect(await notes(s.done.id, 'ASSIGNMENT_DUE')).toHaveLength(0);
    expect(push.to('ExponentPushToken[todo]')[0]).toMatchObject({ title: 'Due tomorrow' });

    expect(await runAssignmentDueJob(app.prisma, new Date(s.now.getTime() + H))).toBe(0);
    expect(await app.prisma.notification.count({ where: { type: 'ASSIGNMENT_DUE' } })).toBe(2);
    const claims = await app.prisma.assignmentDueReminder.findMany({ where: { assignmentId: s.a.id } });
    expect(claims.map((c) => c.studentId).sort()).toEqual([s.todo.id, s.returned.id].sort());
    expect(claims.every((c) => c.dueAt.getTime() === s.a.dueDate!.getTime())).toBe(true);
  });

  it('parallel runs (two processes) do not duplicate', async () => {
    const s = await setup(5 * H);
    const [x, y] = await Promise.all([runAssignmentDueJob(app.prisma, s.now), runAssignmentDueJob(app.prisma, s.now)]);
    expect(x + y).toBe(2);
    expect(await app.prisma.notification.count({ where: { type: 'ASSIGNMENT_DUE' } })).toBe(2);
  });

  it('a moved deadline is reminded again', async () => {
    const s = await setup(10 * H);
    await runAssignmentDueJob(app.prisma, s.now);
    await app.prisma.assignment.update({ where: { id: s.a.id }, data: { dueDate: new Date(s.now.getTime() + 20 * H) } });
    expect(await runAssignmentDueJob(app.prisma, s.now)).toBe(2);
    expect(await notes(s.todo.id, 'ASSIGNMENT_DUE')).toHaveLength(2);
  });

  it('not yet within 24 h, already past, or inactive → nothing', async () => {
    const s = await setup(30 * H);
    expect(await runAssignmentDueJob(app.prisma, s.now)).toBe(0);
    await app.prisma.assignment.update({ where: { id: s.a.id }, data: { dueDate: new Date(s.now.getTime() - H) } });
    expect(await runAssignmentDueJob(app.prisma, s.now)).toBe(0);
    await app.prisma.assignment.update({ where: { id: s.a.id }, data: { dueDate: new Date(s.now.getTime() + H), isActive: false } });
    expect(await runAssignmentDueJob(app.prisma, s.now)).toBe(0);
    expect(await app.prisma.notification.count()).toBe(0);
  });

  it('assignment of a lesson that is still closed for the student → nothing (title must not leak)', async () => {
    const teacher = await createTeacher(app.prisma);
    const { course, lessons } = await createCourse(app.prisma, { lessons: 1, teacherId: teacher.id });
    const st = await createStudent(app.prisma);
    await enroll(app.prisma, st.id, course.id);
    const now = new Date();
    await app.prisma.assignment.create({ data: { courseId: course.id, title: 'Secret', lessonId: lessons[0].id, dueDate: new Date(now.getTime() + H) } });
    expect(await runAssignmentDueJob(app.prisma, now)).toBe(0);
  });
});
