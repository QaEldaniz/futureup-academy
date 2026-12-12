import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  App, buildTestApp, resetDb, createStudent, createCourse, createTeacher, createAdmin, enroll, bearer, openLessonsForUngrouped,
} from './helpers';
import { bakuDateString } from '../src/utils/activity.js';
import { riskOf } from '../src/utils/ceo-activity.js';

// «Student progress»: shared report (utils/student-progress.ts) behind GET /api/admin/ceo/activity and
// GET /api/teacher/courses/:courseId/progress(/:studentId).

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); });

const DAY = 86400_000;
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);

async function ceo() {
  const u = await app.prisma.user.create({ data: { name: 'CEO', email: `ceo-${Date.now()}@test.local`, password: 'x', role: 'CEO' } });
  return bearer(app, u.id, 'admin', 'CEO');
}

/**
 * Course with 3 lessons, lessons 1-2 opened for the group «Main».
 * Quizzes: L1 (lesson 1), L3 (lesson 3, closed), free (no lesson), exam (EXAM without lesson, closed), practice.
 * Assignments: A1 (lesson 1, overdue), A3 (lesson 3, closed, overdue), free (no lesson, not due).
 */
async function seed() {
  const teacher = await createTeacher(app.prisma);
  const { course, lessons } = await createCourse(app.prisma, { lessons: 3, teacherId: teacher.id });
  const active = await createStudent(app.prisma, { name: 'Aysel' });
  const ghost = await createStudent(app.prisma, { name: 'Ghost' });
  for (const s of [active, ghost]) await enroll(app.prisma, s.id, course.id);
  const group = await openLessonsForUngrouped(app.prisma, course.id, [lessons[0].id, lessons[1].id]);
  await app.prisma.student.update({ where: { id: active.id }, data: { lastLoginAt: new Date() } });
  await app.prisma.studentActivity.create({
    data: { studentId: active.id, date: day(bakuDateString()), activeSeconds: 600, passiveSeconds: 0, lastPingAt: new Date() },
  });

  const quiz = (title: string, extra: Record<string, unknown> = {}) =>
    app.prisma.quiz.create({ data: { courseId: course.id, title, isPublished: true, ...extra } });
  const qL1 = await quiz('L1', { lessonId: lessons[0].id });
  const qL3 = await quiz('L3', { lessonId: lessons[2].id });
  const qFree = await quiz('free');
  const qExam = await quiz('exam', { kind: 'EXAM' });
  await quiz('practice', { kind: 'PRACTICE', category: 'logic' });

  const past = new Date(Date.now() - 2 * DAY);
  const aL1 = await app.prisma.assignment.create({ data: { courseId: course.id, title: 'A1', lessonId: lessons[0].id, dueDate: past } });
  const aL3 = await app.prisma.assignment.create({ data: { courseId: course.id, title: 'A3', lessonId: lessons[2].id, dueDate: past } });
  const aFree = await app.prisma.assignment.create({ data: { courseId: course.id, title: 'free', dueDate: new Date(Date.now() + 5 * DAY) } });

  await app.prisma.quizAttempt.createMany({
    data: [
      // real finished attempts are stored as GRADED
      { quizId: qL1.id, studentId: active.id, score: 90, status: 'GRADED', completedAt: new Date() },
      { quizId: qFree.id, studentId: active.id, score: 70, status: 'IN_PROGRESS' },
      // attempt on a quiz of a closed lesson: not available → not counted
      { quizId: qL3.id, studentId: active.id, score: 10, status: 'GRADED', completedAt: new Date() },
    ],
  });
  await app.prisma.assignmentSubmission.createMany({
    data: [
      { assignmentId: aFree.id, studentId: active.id, status: 'SUBMITTED', submittedAt: new Date() },
      { assignmentId: aL3.id, studentId: active.id, status: 'SUBMITTED', submittedAt: new Date() },
    ],
  });

  // AI questions: 2 in the period, 1 answer (not a question), 1 question 40 days ago
  await app.prisma.aiChatMessage.createMany({
    data: [
      { studentId: active.id, courseId: course.id, role: 'user', content: 'q1' },
      { studentId: active.id, courseId: course.id, role: 'user', content: 'q2' },
      { studentId: active.id, courseId: course.id, role: 'assistant', content: 'a' },
      { studentId: active.id, courseId: course.id, role: 'user', content: 'old', createdAt: new Date(Date.now() - 40 * DAY) },
    ],
  });
  const bug = (verdict: string, teacherVerdict: string | null = null) => ({
    studentId: active.id, courseId: course.id, title: 'b', steps: 's', expected: 'e', actual: 'a', verdict, teacherVerdict,
  });
  await app.prisma.bugReport.createMany({ data: [bug('found'), bug('not_a_bug', 'found'), bug('found', 'duplicate')] });

  return { teacher, course, lessons, group, active, ghost, qExam, aL1, aL3, aFree };
}

describe('student progress report (CEO /activity)', () => {
  it('counts only quizzes / assignments available to the student; GRADED attempts; pending review; AI; bug reports', async () => {
    const { active, group, qExam } = await seed();
    const h = await ceo();
    let res = await app.inject({ method: 'GET', url: '/api/admin/ceo/activity?period=30d', headers: h });
    expect(res.statusCode).toBe(200);
    let a = res.json().data.students.find((s: any) => s.student.id === active.id);
    // available quizzes: L1 + free (L3 closed, exam not opened, practice never counted)
    expect(a.quizzes).toEqual({ avg: 90, done: 1, passed: 1, total: 2 });
    // available assignments: A1 + free; overdue only A1 (A3 is closed)
    expect(a.assignments).toEqual({ avg: null, submitted: 1, total: 2, overdue: 1, pendingReview: 1, optionalTotal: 0, optionalSubmitted: 0 });
    expect(a.ai).toEqual({ questions: 2 });
    expect(a.bugReports).toEqual({ total: 3, found: 2 });
    expect(a.neverLoggedIn).toBe(false);
    expect(a.courses[0]).toMatchObject({ quizzesTotal: 2, assignmentsTotal: 2, assignmentsPending: 1, aiQuestions: 2, bugReports: 3, bugReportsFound: 2 });

    // the module exam becomes available once opened for the group
    await app.prisma.groupQuizAccess.create({ data: { groupId: group.id, quizId: qExam.id, openedAt: new Date() } });
    res = await app.inject({ method: 'GET', url: '/api/admin/ceo/activity?period=all', headers: h });
    a = res.json().data.students.find((s: any) => s.student.id === active.id);
    expect(a.quizzes.total).toBe(3);
    expect(a.ai.questions).toBe(3);
  });

  it('never logged in → high risk, summary counters', async () => {
    const { active, ghost } = await seed();
    const d = (await app.inject({ method: 'GET', url: '/api/admin/ceo/activity', headers: await ceo() })).json().data;
    const g = d.students.find((s: any) => s.student.id === ghost.id);
    expect(g.neverLoggedIn).toBe(true);
    expect(g.risk.level).toBe('high');
    expect(g.risk.reasons[0]).toBe('never_logged_in');
    expect(g.risk.reasons).not.toContain('inactive');
    expect(d.students.find((s: any) => s.student.id === active.id).neverLoggedIn).toBe(false);
    expect(d.summary).toMatchObject({ students: 2, neverLoggedIn: 1, pendingReview: 1 });
  });

  it('a student who logged in but has no activity rows is not «never logged in»', async () => {
    const { ghost } = await seed();
    await app.prisma.student.update({ where: { id: ghost.id }, data: { lastLoginAt: new Date() } });
    const d = (await app.inject({ method: 'GET', url: '/api/admin/ceo/activity', headers: await ceo() })).json().data;
    const g = d.students.find((s: any) => s.student.id === ghost.id);
    expect(g.neverLoggedIn).toBe(false);
    expect(g.risk.reasons).toContain('inactive');
    expect(d.summary.neverLoggedIn).toBe(0);
  });

  it('detail lists only available quizzes / assignments with pending review', async () => {
    const { active } = await seed();
    const d = (await app.inject({ method: 'GET', url: `/api/admin/ceo/activity/${active.id}?period=7d`, headers: await ceo() })).json().data;
    expect(d.quizzes.map((q: any) => q.title).sort()).toEqual(['L1', 'free']);
    expect(d.quizzes.find((q: any) => q.title === 'L1')).toMatchObject({ best: 90, attempts: 1, passed: true });
    expect(d.assignments.map((a: any) => [a.title, a.status, a.overdue, a.pendingReview])).toEqual([
      ['A1', 'NOT_SUBMITTED', true, false], ['free', 'SUBMITTED', false, true],
    ]);
  });
});

describe('GET /api/teacher/courses/:courseId/progress', () => {
  it('teacher of the course gets the report (no phones); groups for the filter', async () => {
    const { teacher, course, active, ghost, group } = await seed();
    const res = await app.inject({ method: 'GET', url: `/api/teacher/courses/${course.id}/progress?period=30d&sort=risk`, headers: bearer(app, teacher.id, 'teacher') });
    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(d.course.id).toBe(course.id);
    expect(d.groups).toEqual([{ id: group.id, name: 'Main' }]);
    expect(d.summary).toMatchObject({ students: 2, neverLoggedIn: 1, pendingReview: 1 });
    expect(d.students[0].student.id).toBe(ghost.id); // sort=risk: high first
    const a = d.students.find((s: any) => s.student.id === active.id);
    expect(a.student).not.toHaveProperty('phone');
    expect(a.quizzes.total).toBe(2);
    expect(a.assignments).toMatchObject({ total: 2, pendingReview: 1 });

    const byGroup = (await app.inject({ method: 'GET', url: `/api/teacher/courses/${course.id}/progress?groupId=none`, headers: bearer(app, teacher.id, 'teacher') })).json().data;
    expect(byGroup.students).toHaveLength(0);

    const detail = await app.inject({ method: 'GET', url: `/api/teacher/courses/${course.id}/progress/${active.id}`, headers: bearer(app, teacher.id, 'teacher') });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().data.student).toMatchObject({ id: active.id, name: 'Aysel' });
    const outsider = await createStudent(app.prisma);
    expect((await app.inject({ method: 'GET', url: `/api/teacher/courses/${course.id}/progress/${outsider.id}`, headers: bearer(app, teacher.id, 'teacher') })).statusCode).toBe(404);
  });

  it('teacher of another course → 403, student → 403, no token → 401, admin → 200', async () => {
    const { course, active } = await seed();
    const other = await createTeacher(app.prisma);
    await createCourse(app.prisma, { teacherId: other.id });
    const url = `/api/teacher/courses/${course.id}/progress`;
    expect((await app.inject({ method: 'GET', url, headers: bearer(app, other.id, 'teacher') })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: `${url}/${active.id}`, headers: bearer(app, other.id, 'teacher') })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url, headers: bearer(app, active.id, 'student') })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
    const admin = await createAdmin(app.prisma);
    expect((await app.inject({ method: 'GET', url, headers: bearer(app, admin.id, 'admin', 'ADMIN') })).statusCode).toBe(200);
  });
});

describe('riskOf: never logged in', () => {
  it('is always high and replaces «inactive»', () => {
    const now = new Date();
    expect(riskOf({ lastSeenAt: null, attendancePercent: null, overall: null, overdue: 0, neverLoggedIn: true }, now))
      .toEqual({ level: 'high', reasons: ['never_logged_in'] });
    expect(riskOf({ lastSeenAt: null, attendancePercent: null, overall: null, overdue: 0 }, now))
      .toEqual({ level: 'medium', reasons: ['inactive'] });
  });
});
