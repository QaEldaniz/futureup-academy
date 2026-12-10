import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  App, buildTestApp, resetDb, createStudent, createTeacher, createAdmin, createCourse, enroll, bearer,
} from './helpers';
import { installFakePush, flushPushes, FakePush } from './push-fake';
import { runAssignmentDueJob } from '../src/utils/course-events.js';
import {
  endOfBakuDay, defaultLessonDueAt, effectiveDueDate, studentDeadline, parseDueInput,
} from '../src/utils/deadlines.js';

// Per-group lesson deadlines (GroupLesson.dueAt) + the teachers' «На проверку» queue.

let app: App;
let push: FakePush;
beforeAll(async () => { app = await buildTestApp(); push = installFakePush(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); push.reset(); });

const H = 3600_000;
const DAY = 24 * H;
/** Baku wall time (UTC+4) as a UTC instant. */
const baku = (y: number, m: number, d: number, hh = 0, mm = 0, ss = 0) => new Date(Date.UTC(y, m - 1, d, hh - 4, mm, ss));

describe('deadline helpers', () => {
  it('endOfBakuDay: 23:59:59 Asia/Baku of the Baku calendar day (+N days)', () => {
    expect(endOfBakuDay(baku(2026, 12, 10, 12)).toISOString()).toBe('2026-12-10T19:59:59.000Z');
    // 01:30 Baku on Dec 11 is still Dec 10 in UTC — the Baku day counts
    expect(endOfBakuDay(baku(2026, 12, 11, 1, 30)).toISOString()).toBe('2026-12-11T19:59:59.000Z');
    expect(defaultLessonDueAt(baku(2026, 12, 28, 18)).toISOString()).toBe('2027-01-04T19:59:59.000Z');
  });

  it('effectiveDueDate: assignment.dueDate wins, else the group lesson deadline, else none', () => {
    const own = new Date('2026-12-20T10:00:00Z');
    const group = new Date('2026-12-15T19:59:59Z');
    const access = { ordered: [{ lessonId: 'L1', position: 1, openedAt: new Date(), openedById: null, dueAt: group, open: true }] };
    expect(effectiveDueDate({ dueDate: own, lessonId: 'L1' }, access)).toEqual(own);
    expect(effectiveDueDate({ dueDate: null, lessonId: 'L1' }, access)).toEqual(group);
    expect(effectiveDueDate({ dueDate: null, lessonId: 'L2' }, access)).toBeNull();
    expect(effectiveDueDate({ dueDate: null, lessonId: null }, access)).toBeNull();
    expect(effectiveDueDate({ dueDate: null, lessonId: 'L1' }, null)).toBeNull();

    const now = new Date('2026-12-16T00:00:00Z');
    expect(studentDeadline({ dueDate: null, lessonId: 'L1' }, access, null, now)).toEqual({ dueDate: group, ownDueDate: null, dueSource: 'group', isOverdue: true });
    expect(studentDeadline({ dueDate: null, lessonId: 'L1' }, access, 'SUBMITTED', now).isOverdue).toBe(false);
    expect(studentDeadline({ dueDate: own, lessonId: 'L1' }, access, null, now)).toMatchObject({ dueSource: 'assignment', isOverdue: false });
  });

  it('parseDueInput', () => {
    expect(parseDueInput(null)).toBeNull();
    expect(parseDueInput('')).toBeNull();
    expect(parseDueInput('2026-12-20')?.toISOString()).toBe('2026-12-20T19:59:59.000Z');
    expect(parseDueInput('2026-12-20T08:00:00.000Z')?.toISOString()).toBe('2026-12-20T08:00:00.000Z');
    expect(parseDueInput('2026-02-31')).toBeUndefined();
    expect(parseDueInput('soon')).toBeUndefined();
    expect(parseDueInput(42)).toBeUndefined();
  });
});

async function setup() {
  const teacher = await createTeacher(app.prisma);
  const { course, lessons } = await createCourse(app.prisma, { lessons: 2, teacherId: teacher.id });
  const groupA = await app.prisma.group.create({ data: { courseId: course.id, name: 'A' } });
  const groupB = await app.prisma.group.create({ data: { courseId: course.id, name: 'B' } });
  const stA = await createStudent(app.prisma, { name: 'Ann' });
  const stB = await createStudent(app.prisma, { name: 'Bob' });
  await enroll(app.prisma, stA.id, course.id, groupA.id);
  await enroll(app.prisma, stB.id, course.id, groupB.id);
  const h = bearer(app, teacher.id, 'teacher');
  const base = `/api/teacher/courses/${course.id}/lesson-groups`;
  const open = (groupId: string, payload: object) => app.inject({ method: 'POST', url: `${base}/${groupId}/open`, headers: h, payload });
  const setDue = (groupId: string, lessonId: string, dueAt: unknown, headers = h) =>
    app.inject({ method: 'PUT', url: `${base}/${groupId}/lessons/${lessonId}/due`, headers, payload: { dueAt } });
  const gl = (groupId: string, lessonId: string) => app.prisma.groupLesson.findUnique({ where: { groupId_lessonId: { groupId, lessonId } } });
  return { teacher, course, lessons, groupA, groupB, stA, stB, h, base, open, setDue, gl };
}

describe('opening a lesson sets the group deadline', () => {
  it('open → dueAt = end of the Baku day 7 days later; returned in the group state', async () => {
    const s = await setup();
    const before = new Date();
    const res = await s.open(s.groupA.id, { lessonIds: [s.lessons[0].id] });
    expect(res.statusCode).toBe(200);
    const row = await s.gl(s.groupA.id, s.lessons[0].id);
    expect(row?.openedAt).toBeTruthy();
    expect(row?.dueAt?.toISOString()).toBe(defaultLessonDueAt(row!.openedAt!).toISOString());
    expect(row!.dueAt!.getTime()).toBeGreaterThan(before.getTime() + 6 * DAY);
    const lesson = res.json().data.lessons.find((l: { lessonId: string }) => l.lessonId === s.lessons[0].id);
    expect(new Date(lesson.dueAt).getTime()).toBe(row!.dueAt!.getTime());
    // other group untouched
    expect((await s.gl(s.groupB.id, s.lessons[0].id))?.dueAt ?? null).toBeNull();
  });

  it('a deadline set in advance is kept; closing keeps it; a past one is refreshed on reopening', async () => {
    const s = await setup();
    await s.open(s.groupA.id, { next: true }); // creates the rows
    const custom = new Date(Date.now() + 3 * DAY);
    expect((await s.setDue(s.groupA.id, s.lessons[1].id, custom.toISOString())).statusCode).toBe(200);
    await s.open(s.groupA.id, { lessonIds: [s.lessons[1].id] });
    expect((await s.gl(s.groupA.id, s.lessons[1].id))?.dueAt?.getTime()).toBe(custom.getTime());

    await app.inject({ method: 'POST', url: `${s.base}/${s.groupA.id}/close`, headers: s.h, payload: { lessonIds: [s.lessons[1].id] } });
    expect((await s.gl(s.groupA.id, s.lessons[1].id))?.dueAt?.getTime()).toBe(custom.getTime());

    await app.prisma.groupLesson.update({ where: { groupId_lessonId: { groupId: s.groupA.id, lessonId: s.lessons[1].id } }, data: { dueAt: new Date(Date.now() - DAY) } });
    await s.open(s.groupA.id, { lessonIds: [s.lessons[1].id] });
    expect((await s.gl(s.groupA.id, s.lessons[1].id))!.dueAt!.getTime()).toBeGreaterThan(Date.now() + 6 * DAY);
  });

  it('PUT …/due: set by day, clear; validation; staff scope', async () => {
    const s = await setup();
    await s.open(s.groupA.id, { lessonIds: [s.lessons[0].id] });
    const res = await s.setDue(s.groupA.id, s.lessons[0].id, '2030-01-15');
    expect(res.statusCode).toBe(200);
    expect((await s.gl(s.groupA.id, s.lessons[0].id))?.dueAt?.toISOString()).toBe('2030-01-15T19:59:59.000Z');
    expect((await s.setDue(s.groupA.id, s.lessons[0].id, null)).statusCode).toBe(200);
    expect((await s.gl(s.groupA.id, s.lessons[0].id))?.dueAt).toBeNull();

    expect((await s.setDue(s.groupA.id, s.lessons[0].id, 'tomorrow')).statusCode).toBe(400);
    expect((await s.setDue(s.groupA.id, 'nope', null)).statusCode).toBe(404);
    const other = await createTeacher(app.prisma);
    expect((await s.setDue(s.groupA.id, s.lessons[0].id, null, bearer(app, other.id, 'teacher'))).statusCode).toBe(403);
    expect((await s.setDue(s.groupA.id, s.lessons[0].id, null, bearer(app, s.stA.id, 'student'))).statusCode).toBe(403);
    const editor = await createAdmin(app.prisma, { role: 'EDITOR' });
    expect((await s.setDue(s.groupA.id, s.lessons[0].id, null, bearer(app, editor.id, 'admin', 'EDITOR'))).statusCode).toBe(403);
    const admin = await createAdmin(app.prisma);
    expect((await s.setDue(s.groupA.id, s.lessons[0].id, '2030-01-16', bearer(app, admin.id, 'admin', 'ADMIN'))).statusCode).toBe(200);
  });
});

describe('students see the effective (per-group) deadline', () => {
  it('lists, detail, lesson page: group deadline as dueDate + overdue; own dueDate wins; submit after it is LATE', async () => {
    const s = await setup();
    await s.open(s.groupA.id, { lessonIds: [s.lessons[0].id] });
    await s.open(s.groupB.id, { lessonIds: [s.lessons[0].id] });
    const past = new Date(Date.now() - H);
    await app.prisma.groupLesson.update({ where: { groupId_lessonId: { groupId: s.groupA.id, lessonId: s.lessons[0].id } }, data: { dueAt: past } });
    const hw = await app.prisma.assignment.create({ data: { courseId: s.course.id, title: 'HW1', lessonId: s.lessons[0].id } });
    const ownDue = new Date(Date.now() + 2 * DAY);
    const proj = await app.prisma.assignment.create({ data: { courseId: s.course.id, title: 'Own', lessonId: s.lessons[0].id, dueDate: ownDue } });
    const hA = bearer(app, s.stA.id, 'student');
    const hB = bearer(app, s.stB.id, 'student');

    const listA = (await app.inject({ method: 'GET', url: `/api/assignments/student/courses/${s.course.id}`, headers: hA })).json().data;
    const hwA = listA.find((a: { id: string }) => a.id === hw.id);
    expect(hwA).toMatchObject({ dueSource: 'group', ownDueDate: null, isOverdue: true });
    expect(new Date(hwA.dueDate).getTime()).toBe(past.getTime());
    expect(listA.find((a: { id: string }) => a.id === proj.id)).toMatchObject({ dueSource: 'assignment', isOverdue: false });

    const listB = (await app.inject({ method: 'GET', url: `/api/assignments/student/courses/${s.course.id}`, headers: hB })).json().data;
    const hwB = listB.find((a: { id: string }) => a.id === hw.id);
    expect(hwB.isOverdue).toBe(false);
    expect(new Date(hwB.dueDate).getTime()).toBeGreaterThan(Date.now() + 6 * DAY);

    const my = (await app.inject({ method: 'GET', url: '/api/assignments/student/my?status=overdue', headers: hA })).json().data;
    expect(my.map((a: { id: string }) => a.id)).toEqual([hw.id]);

    const detail = (await app.inject({ method: 'GET', url: `/api/assignments/student/courses/${s.course.id}/${hw.id}`, headers: hA })).json().data;
    expect(detail).toMatchObject({ dueSource: 'group', isOverdue: true });

    const lesson = (await app.inject({ method: 'GET', url: `/api/student/courses/${s.course.id}/lessons/${s.lessons[0].id}`, headers: hA })).json().data;
    expect(lesson.assignments.find((a: { id: string }) => a.id === hw.id)).toMatchObject({ dueSource: 'group', isOverdue: true });

    const subA = await app.inject({ method: 'POST', url: `/api/assignments/student/courses/${s.course.id}/${hw.id}/submit`, headers: hA, payload: { text: 'done' } });
    expect(subA.json().data.status).toBe('LATE');
    const subB = await app.inject({ method: 'POST', url: `/api/assignments/student/courses/${s.course.id}/${hw.id}/submit`, headers: hB, payload: { text: 'done' } });
    expect(subB.json().data.status).toBe('SUBMITTED');

    // the teacher still sees (and edits) the assignment's own dueDate, not a group's
    const teacherList = (await app.inject({ method: 'GET', url: `/api/assignments/courses/${s.course.id}`, headers: s.h })).json().data;
    expect(teacherList.find((a: { id: string }) => a.id === hw.id).dueDate).toBeNull();
  });
});

describe('ASSIGNMENT_DUE with per-group deadlines', () => {
  it('group deadline within 24 h → that group only, once per student and deadline; a moved deadline reminds again', async () => {
    const s = await setup();
    await s.open(s.groupA.id, { lessonIds: [s.lessons[0].id] });
    await s.open(s.groupB.id, { lessonIds: [s.lessons[0].id] });
    const hw = await app.prisma.assignment.create({ data: { courseId: s.course.id, title: 'HW1', lessonId: s.lessons[0].id } });
    const now = new Date();
    const dueA = new Date(now.getTime() + 5 * H);
    await app.prisma.groupLesson.update({ where: { groupId_lessonId: { groupId: s.groupA.id, lessonId: s.lessons[0].id } }, data: { dueAt: dueA } });
    await app.prisma.deviceToken.create({ data: { userId: s.stA.id, userType: 'student', token: 'ExponentPushToken[a]', platform: 'ios', locale: 'en' } });

    const [x, y] = await Promise.all([runAssignmentDueJob(app.prisma, now), runAssignmentDueJob(app.prisma, now)]);
    expect(x + y).toBe(1);
    await flushPushes();
    const notes = await app.prisma.notification.findMany({ where: { type: 'ASSIGNMENT_DUE' } });
    expect(notes.map((n) => n.userId)).toEqual([s.stA.id]);
    expect(notes[0].link).toBe(`/lms/student/courses/${s.course.id}/assignments?assignment=${hw.id}`);
    expect(push.to('ExponentPushToken[a]')).toHaveLength(1);
    expect(await runAssignmentDueJob(app.prisma, new Date(now.getTime() + H))).toBe(0);

    // the teacher moves the deadline → reminded again for the new one
    await app.prisma.groupLesson.update({ where: { groupId_lessonId: { groupId: s.groupA.id, lessonId: s.lessons[0].id } }, data: { dueAt: new Date(now.getTime() + 10 * H) } });
    expect(await runAssignmentDueJob(app.prisma, now)).toBe(1);

    // handed in → no reminder; an assignment's own dueDate replaces the group deadline
    await app.prisma.assignmentSubmission.create({ data: { assignmentId: hw.id, studentId: s.stA.id, status: 'SUBMITTED', submittedAt: now } });
    await app.prisma.groupLesson.update({ where: { groupId_lessonId: { groupId: s.groupA.id, lessonId: s.lessons[0].id } }, data: { dueAt: new Date(now.getTime() + 12 * H) } });
    expect(await runAssignmentDueJob(app.prisma, now)).toBe(0);
    await app.prisma.groupLesson.update({ where: { groupId_lessonId: { groupId: s.groupB.id, lessonId: s.lessons[0].id } }, data: { dueAt: new Date(now.getTime() + 3 * H) } });
    await app.prisma.assignment.update({ where: { id: hw.id }, data: { dueDate: new Date(now.getTime() + 30 * H) } });
    expect(await runAssignmentDueJob(app.prisma, now)).toBe(0);
  });
});

describe('GET /api/teacher/review-queue («На проверку»)', () => {
  it('submitted / late / resubmitted-after-return, oldest first, own courses only; graded, returned and test students excluded', async () => {
    const s = await setup();
    const hw = await app.prisma.assignment.create({ data: { courseId: s.course.id, title: 'HW1', lessonId: s.lessons[0].id } });
    const hw2 = await app.prisma.assignment.create({ data: { courseId: s.course.id, title: 'HW2' } });
    const stC = await createStudent(app.prisma, { name: 'Cat' });
    const stD = await createStudent(app.prisma, { name: 'Dan' });
    const tester = await createStudent(app.prisma, { isTest: true });
    for (const st of [stC, stD, tester]) await enroll(app.prisma, st.id, s.course.id, s.groupA.id);
    const t = (daysAgo: number) => new Date(Date.now() - daysAgo * DAY);
    const sB = await app.prisma.assignmentSubmission.create({ data: { assignmentId: hw.id, studentId: s.stB.id, status: 'LATE', submittedAt: t(5) } });
    const sA = await app.prisma.assignmentSubmission.create({ data: { assignmentId: hw.id, studentId: s.stA.id, status: 'SUBMITTED', submittedAt: t(1) } });
    const sC = await app.prisma.assignmentSubmission.create({ data: { assignmentId: hw2.id, studentId: stC.id, status: 'SUBMITTED', submittedAt: t(3) } });
    await app.prisma.assignmentSubmission.create({ data: { assignmentId: hw2.id, studentId: stD.id, status: 'GRADED', grade: 90, submittedAt: t(9) } });
    await app.prisma.assignmentSubmission.create({ data: { assignmentId: hw2.id, studentId: s.stA.id, status: 'RETURNED', submittedAt: t(8) } });
    await app.prisma.assignmentSubmission.create({ data: { assignmentId: hw2.id, studentId: tester.id, status: 'SUBMITTED', submittedAt: t(10) } });
    // another course of another teacher
    const otherT = await createTeacher(app.prisma);
    const other = await createCourse(app.prisma, { lessons: 0, teacherId: otherT.id });
    const ox = await app.prisma.assignment.create({ data: { courseId: other.course.id, title: 'X' } });
    await enroll(app.prisma, stD.id, other.course.id);
    const sX = await app.prisma.assignmentSubmission.create({ data: { assignmentId: ox.id, studentId: stD.id, status: 'SUBMITTED', submittedAt: t(20) } });

    const res = await app.inject({ method: 'GET', url: '/api/teacher/review-queue', headers: s.h });
    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(d.total).toBe(3);
    expect(d.items.map((i: { submissionId: string }) => i.submissionId)).toEqual([sB.id, sC.id, sA.id]);
    expect(d.items[0]).toMatchObject({
      status: 'LATE', student: { id: s.stB.id, name: 'Bob' }, assignment: { id: hw.id, title: 'HW1' },
      course: { id: s.course.id }, group: { id: s.groupB.id, name: 'B' },
      link: `/lms/teacher/courses/${s.course.id}/assignments?assignment=${hw.id}&submission=${sB.id}`,
    });

    // returned, then resubmitted → back in the queue (the submit endpoint sets SUBMITTED again)
    const returned = await app.prisma.assignmentSubmission.findFirst({ where: { studentId: s.stA.id, assignmentId: hw2.id } });
    const resub = await app.inject({ method: 'POST', url: `/api/assignments/student/courses/${s.course.id}/${hw2.id}/submit`, headers: bearer(app, s.stA.id, 'student'), payload: { text: 'v2' } });
    expect(resub.statusCode).toBe(201);
    const d2 = (await app.inject({ method: 'GET', url: '/api/teacher/review-queue', headers: s.h })).json().data;
    expect(d2.total).toBe(4);
    expect(d2.items.at(-1).submissionId).toBe(returned!.id);

    // grading removes it
    await app.inject({ method: 'PUT', url: `/api/assignments/submissions/${sB.id}/grade`, headers: s.h, payload: { grade: 80 } });
    expect((await app.inject({ method: 'GET', url: '/api/teacher/review-queue', headers: s.h })).json().data.total).toBe(3);

    // scope: another course → 403 for this teacher; admins see every course
    expect((await app.inject({ method: 'GET', url: `/api/teacher/review-queue?courseId=${other.course.id}`, headers: s.h })).statusCode).toBe(403);
    const admin = await createAdmin(app.prisma);
    const all = (await app.inject({ method: 'GET', url: '/api/teacher/review-queue', headers: bearer(app, admin.id, 'admin', 'ADMIN') })).json().data;
    expect(all.total).toBe(4);
    expect(all.items[0].submissionId).toBe(sX.id);
    expect((await app.inject({ method: 'GET', url: '/api/teacher/review-queue', headers: bearer(app, s.stA.id, 'student') })).statusCode).toBe(403);
  });
});
