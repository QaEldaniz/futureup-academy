import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  App, buildTestApp, resetDb, createStudent, createCourse, createTeacher, enroll, bearer, openLessonsForUngrouped,
} from './helpers';
import { courseRunning, lowWork, riskOf } from '../src/utils/ceo-activity.js';
import { runAssignmentDueJob } from '../src/utils/course-events.js';

// LMS UX fixes: attendance without marks, «almost nothing done» risk, optional («Доп.») assignments,
// GET /api/student/todo («Сделать сейчас»).

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); });

const DAY = 86400_000;
const H = 3600_000;

/** Course with `lessons` lessons, the first `open` opened for the group «Main» `openedDaysAgo` days ago. */
async function seed(opts: { lessons?: number; open?: number; openedDaysAgo?: number } = {}) {
  const teacher = await createTeacher(app.prisma);
  const { course, lessons } = await createCourse(app.prisma, { lessons: opts.lessons ?? 3, teacherId: teacher.id });
  const student = await createStudent(app.prisma, { name: 'Aysel' });
  await enroll(app.prisma, student.id, course.id);
  const open = lessons.slice(0, opts.open ?? 2);
  const group = await openLessonsForUngrouped(app.prisma, course.id, open.map((l) => l.id));
  if (opts.openedDaysAgo) {
    await app.prisma.groupLesson.updateMany({ where: { groupId: group.id }, data: { openedAt: new Date(Date.now() - opts.openedDaysAgo * DAY) } });
    await app.prisma.groupLesson.updateMany({ where: { groupId: group.id, lessonId: { notIn: open.map((l) => l.id) } }, data: { openedAt: null } });
  }
  await app.prisma.student.update({ where: { id: student.id }, data: { lastLoginAt: new Date() } });
  await app.prisma.studentActivity.create({
    data: { studentId: student.id, date: new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`), activeSeconds: 1500, passiveSeconds: 0, lastPingAt: new Date() },
  });
  return { teacher, course, lessons, student, group, th: bearer(app, teacher.id, 'teacher'), sh: bearer(app, student.id, 'student') };
}

const progress = async (s: Awaited<ReturnType<typeof seed>>) => {
  const res = await app.inject({ method: 'GET', url: `/api/teacher/courses/${s.course.id}/progress?period=30d`, headers: s.th });
  expect(res.statusCode).toBe(200);
  return res.json().data.students.find((x: any) => x.student.id === s.student.id);
};

describe('attendance without marks', () => {
  it('is null («—»), not 100%, and does not count as good or bad in the risk', async () => {
    const s = await seed();
    const row = await progress(s);
    expect(row.attendance).toMatchObject({ total: 0, percent: null });
    expect(row.courses[0].attendance.percent).toBeNull();
    expect(row.risk.reasons).not.toContain('attendance');

    // only «excused» marks: still nothing to judge
    await app.prisma.attendance.create({ data: { studentId: s.student.id, courseId: s.course.id, date: new Date(), status: 'EXCUSED' } });
    expect((await progress(s)).attendance).toMatchObject({ total: 1, excused: 1, percent: null });
  });
});

describe('risk: «almost nothing done»', () => {
  it('riskOf / lowWork / courseRunning rules', () => {
    const now = new Date();
    const base = { lastSeenAt: now, attendancePercent: null, overall: null, overdue: 0 };
    const w = (quizzesDone: number, quizzesTotal: number, assignmentsSubmitted: number, assignmentsTotal: number) =>
      ({ quizzesDone, quizzesTotal, assignmentsSubmitted, assignmentsTotal });
    // nothing at all out of available work → high by itself
    expect(riskOf({ ...base, work: w(0, 12, 0, 30) }, now)).toEqual({ level: 'high', reasons: ['low_work'] });
    // a little (< 10% of both) → attention
    expect(riskOf({ ...base, work: w(1, 12, 1, 30) }, now)).toEqual({ level: 'medium', reasons: ['low_work'] });
    // 10%+ of the quizzes → not low
    expect(lowWork(w(2, 12, 0, 30))).toBe(false);
    expect(lowWork(w(0, 0, 3, 30))).toBe(false);
    expect(lowWork(w(0, 0, 2, 30))).toBe(true);
    // no work available → nothing to judge; not running (work = null) → nothing to judge
    expect(lowWork(w(0, 0, 0, 0))).toBe(false);
    expect(riskOf({ ...base, work: null }, now)).toEqual({ level: 'ok', reasons: [] });
    // never logged in replaces low_work
    expect(riskOf({ ...base, lastSeenAt: null, neverLoggedIn: true, work: w(0, 5, 0, 5) }, now)).toEqual({ level: 'high', reasons: ['never_logged_in'] });
    // overdue: 3+
    expect(riskOf({ ...base, overdue: 2 }, now).reasons).toEqual([]);
    expect(riskOf({ ...base, overdue: 3 }, now)).toEqual({ level: 'medium', reasons: ['overdue'] });

    const at = (days: number) => ({ openedAt: new Date(now.getTime() - days * DAY) });
    expect(courseRunning([], now)).toBe(false);
    expect(courseRunning([at(3), at(1)], now)).toBe(false);
    expect(courseRunning([at(7), at(1)], now)).toBe(true);
    expect(courseRunning([at(1), at(1), at(1), at(1), at(1)], now)).toBe(true);
  });

  it('progress: 0 quizzes / 0 assignments in a running course → high «low_work» with the counts; a new course → not judged', async () => {
    const s = await seed({ lessons: 3, open: 2, openedDaysAgo: 10 });
    for (const l of s.lessons) {
      await app.prisma.assignment.create({ data: { courseId: s.course.id, title: `HW ${l.order}`, lessonId: l.id } });
      const q = await app.prisma.quiz.create({ data: { courseId: s.course.id, title: `Q ${l.order}`, lessonId: l.id, isPublished: true } });
      await app.prisma.quizQuestion.create({ data: { quizId: q.id, type: 'TRUE_FALSE', question: '?', correctAnswer: ['true'] } as any });
    }
    // an optional assignment does not count in the required totals
    await app.prisma.assignment.create({ data: { courseId: s.course.id, title: 'extra', lessonId: s.lessons[0].id, isOptional: true } });

    let row = await progress(s);
    expect(row.assignments).toMatchObject({ submitted: 0, total: 2, optionalTotal: 1, optionalSubmitted: 0 });
    expect(row.quizzes).toMatchObject({ done: 0, total: 2 });
    expect(row.risk).toEqual({
      level: 'high', reasons: ['low_work'],
      work: { quizzesDone: 0, quizzesTotal: 2, assignmentsSubmitted: 0, assignmentsTotal: 2 },
    });

    // the student hands in one required assignment (50%) → no longer «almost nothing»
    const hw = await app.prisma.assignment.findFirstOrThrow({ where: { courseId: s.course.id, title: 'HW 1' } });
    await app.prisma.assignmentSubmission.create({ data: { assignmentId: hw.id, studentId: s.student.id, status: 'SUBMITTED', submittedAt: new Date() } });
    row = await progress(s);
    expect(row.risk).toEqual({ level: 'ok', reasons: [] });

    // a course whose lessons were opened today (2 lessons) is not judged yet
    const fresh = await seed({ lessons: 2, open: 2 });
    await app.prisma.assignment.create({ data: { courseId: fresh.course.id, title: 'HW', lessonId: fresh.lessons[0].id } });
    expect((await progress(fresh)).risk).toEqual({ level: 'ok', reasons: [] });
  });

  it('overdue uses the group deadline; optional assignments are never overdue', async () => {
    const s = await seed({ lessons: 3, open: 3 });
    const past = new Date(Date.now() - DAY);
    await app.prisma.groupLesson.updateMany({ where: { groupId: s.group.id }, data: { dueAt: past } });
    for (const l of s.lessons) await app.prisma.assignment.create({ data: { courseId: s.course.id, title: `HW ${l.order}`, lessonId: l.id } });
    await app.prisma.assignment.create({ data: { courseId: s.course.id, title: 'extra', lessonId: s.lessons[0].id, isOptional: true } });
    const row = await progress(s);
    expect(row.assignments.overdue).toBe(3);
    expect(row.risk.reasons).toContain('overdue');

    const detail = (await app.inject({ method: 'GET', url: `/api/teacher/courses/${s.course.id}/progress/${s.student.id}`, headers: s.th })).json().data;
    const extra = detail.assignments.find((a: any) => a.title === 'extra');
    expect(extra).toMatchObject({ isOptional: true, overdue: false });
    expect(detail.assignments.find((a: any) => a.title === 'HW 1')).toMatchObject({ isOptional: false, overdue: true, dueDate: null });
  });
});

describe('optional («Доп.») assignments', () => {
  it('teacher creates / toggles isOptional; students: badge data, listed after required, not pending / overdue', async () => {
    const s = await seed({ lessons: 2, open: 1 });
    const past = new Date(Date.now() - DAY).toISOString();
    const create = (payload: Record<string, unknown>) =>
      app.inject({ method: 'POST', url: `/api/assignments/courses/${s.course.id}`, headers: s.th, payload: { lessonId: s.lessons[0].id, dueDate: past, ...payload } });
    const extra = (await create({ title: 'extra', isOptional: true })).json().data;
    expect(extra.isOptional).toBe(true);
    const req = (await create({ title: 'required' })).json().data;
    expect(req.isOptional).toBe(false);

    // lists: required first inside the lesson (although created later)
    const list = (await app.inject({ method: 'GET', url: `/api/assignments/student/courses/${s.course.id}`, headers: s.sh })).json().data;
    expect(list.map((a: any) => [a.title, a.isOptional, a.isOverdue])).toEqual([['required', false, true], ['extra', true, false]]);
    const lesson = (await app.inject({ method: 'GET', url: `/api/student/courses/${s.course.id}/lessons/${s.lessons[0].id}`, headers: s.sh })).json().data;
    expect(lesson.assignments.map((a: any) => [a.title, a.isOptional, a.isOverdue])).toEqual([['required', false, true], ['extra', true, false]]);
    const one = (await app.inject({ method: 'GET', url: `/api/assignments/student/courses/${s.course.id}/${extra.id}`, headers: s.sh })).json().data;
    expect(one).toMatchObject({ isOptional: true, isOverdue: false });
    const teacherList = (await app.inject({ method: 'GET', url: `/api/assignments/courses/${s.course.id}`, headers: s.th })).json().data;
    expect(teacherList.map((a: any) => a.title)).toEqual(['required', 'extra']);

    const my = async (status: string) => (await app.inject({ method: 'GET', url: `/api/assignments/student/my?status=${status}`, headers: s.sh })).json().data.map((a: any) => a.title);
    expect(await my('pending')).toEqual(['required']);
    expect(await my('overdue')).toEqual(['required']);

    // an optional assignment can still be submitted and lands in the review queue
    const sub = await app.inject({ method: 'POST', url: `/api/assignments/student/courses/${s.course.id}/${extra.id}/submit`, headers: s.sh, payload: { text: 'done' } });
    expect(sub.statusCode).toBe(201);
    const queue = (await app.inject({ method: 'GET', url: '/api/teacher/review-queue', headers: s.th })).json().data;
    expect(queue.items.map((i: any) => [i.assignment.title, i.assignment.isOptional])).toEqual([['extra', true]]);

    // the teacher makes it required
    const put = await app.inject({ method: 'PUT', url: `/api/assignments/courses/${s.course.id}/${extra.id}`, headers: s.th, payload: { isOptional: false } });
    expect(put.json().data.isOptional).toBe(false);
  });

  it('no 24 h deadline reminder for optional assignments', async () => {
    const s = await seed({ lessons: 1, open: 1 });
    const due = new Date(Date.now() + 5 * H);
    await app.prisma.assignment.create({ data: { courseId: s.course.id, title: 'extra own due', lessonId: s.lessons[0].id, dueDate: due, isOptional: true } });
    await app.prisma.assignment.create({ data: { courseId: s.course.id, title: 'extra group due', lessonId: s.lessons[0].id, isOptional: true } });
    await app.prisma.groupLesson.updateMany({ where: { groupId: s.group.id }, data: { dueAt: due } });
    expect(await runAssignmentDueJob(app.prisma)).toBe(0);
    await app.prisma.assignment.create({ data: { courseId: s.course.id, title: 'required', lessonId: s.lessons[0].id } });
    expect(await runAssignmentDueJob(app.prisma)).toBe(1);
  });
});

describe('GET /api/student/todo («Сделать сейчас»)', () => {
  it('required work not handed in / returned + unpassed quizzes of opened lessons; overdue first, then deadline, then lesson order', async () => {
    const s = await seed({ lessons: 3, open: 2 });
    const [l1, l2, l3] = s.lessons;
    const soon = new Date(Date.now() + 2 * H);
    const later = new Date(Date.now() + 3 * DAY);
    const past = new Date(Date.now() - DAY);
    const asg = (title: string, data: Record<string, unknown>) => app.prisma.assignment.create({ data: { courseId: s.course.id, title, ...data } });
    const a1 = await asg('L1 no deadline', { lessonId: l1.id });
    await asg('L2 later', { lessonId: l2.id, dueDate: later });
    await asg('L2 soon', { lessonId: l2.id, dueDate: soon });
    await asg('L2 overdue', { lessonId: l2.id, dueDate: past });
    await asg('L3 closed', { lessonId: l3.id, dueDate: past });
    await asg('L1 optional', { lessonId: l1.id, dueDate: past, isOptional: true });
    const done = await asg('L1 submitted', { lessonId: l1.id });
    const ret = await asg('L1 returned', { lessonId: l1.id });
    await app.prisma.assignmentSubmission.createMany({
      data: [
        { assignmentId: done.id, studentId: s.student.id, status: 'SUBMITTED', submittedAt: new Date() },
        { assignmentId: ret.id, studentId: s.student.id, status: 'RETURNED', submittedAt: new Date(), feedback: 'fix' },
      ],
    });
    const quiz = async (title: string, lessonId: string) => {
      const q = await app.prisma.quiz.create({ data: { courseId: s.course.id, title, lessonId, isPublished: true, passingScore: 60, maxAttempts: 0 } });
      await app.prisma.quizQuestion.create({ data: { quizId: q.id, type: 'TRUE_FALSE', question: '?', correctAnswer: ['true'] } as any });
      return q;
    };
    const qPassed = await quiz('Q1 passed', l1.id);
    const qFailed = await quiz('Q1 failed', l1.id);
    await quiz('Q3 closed', l3.id);
    await app.prisma.quizAttempt.createMany({
      data: [
        { quizId: qPassed.id, studentId: s.student.id, score: 80, status: 'GRADED', completedAt: new Date() },
        { quizId: qFailed.id, studentId: s.student.id, score: 30, status: 'GRADED', completedAt: new Date() },
      ],
    });

    const res = await app.inject({ method: 'GET', url: '/api/student/todo?limit=20', headers: s.sh });
    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(d.items.map((i: any) => [i.type, i.title])).toEqual([
      ['assignment', 'L2 overdue'],
      ['assignment', 'L2 soon'],
      ['assignment', 'L2 later'],
      ['assignment', 'L1 no deadline'],
      ['assignment', 'L1 returned'],
      ['quiz', 'Q1 failed'],
    ]);
    expect(d.total).toBe(6);
    const first = d.items[0];
    expect(first).toMatchObject({ isOverdue: true, status: 'NOT_SUBMITTED', course: { id: s.course.id }, lesson: { id: l2.id, number: '2' } });
    expect(d.items.find((i: any) => i.title === 'L1 no deadline').href).toBe(`/lms/student/courses/${s.course.id}/assignments?assignment=${a1.id}`);
    expect(d.items.find((i: any) => i.type === 'quiz')).toMatchObject({ status: 'FAILED', href: `/lms/student/courses/${s.course.id}/quizzes?quiz=${qFailed.id}` });

    // default limit = 5
    const def = (await app.inject({ method: 'GET', url: '/api/student/todo', headers: s.sh })).json().data;
    expect(def.items).toHaveLength(5);
    expect(def.total).toBe(6);
  });

  it('no group → nothing gated; test student sees every lesson; teacher → 403, no token → 401', async () => {
    const teacher = await createTeacher(app.prisma);
    const { course, lessons } = await createCourse(app.prisma, { lessons: 2, teacherId: teacher.id });
    await app.prisma.assignment.create({ data: { courseId: course.id, title: 'HW 2', lessonId: lessons[1].id } });
    const loner = await createStudent(app.prisma);
    await enroll(app.prisma, loner.id, course.id);
    expect((await app.inject({ method: 'GET', url: '/api/student/todo', headers: bearer(app, loner.id, 'student') })).json().data).toEqual({ items: [], total: 0 });

    const tester = await createStudent(app.prisma, { isTest: true });
    await enroll(app.prisma, tester.id, course.id);
    const d = (await app.inject({ method: 'GET', url: '/api/student/todo', headers: bearer(app, tester.id, 'student') })).json().data;
    expect(d.items.map((i: any) => i.title)).toEqual(['HW 2']);

    expect((await app.inject({ method: 'GET', url: '/api/student/todo', headers: bearer(app, teacher.id, 'teacher') })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/student/todo' })).statusCode).toBe(401);
  });
});
