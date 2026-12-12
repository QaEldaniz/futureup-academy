import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  App, buildTestApp, resetDb, createStudent, createCourse, createAdmin, enroll, bearer, openLessonsForUngrouped, MOBILE,
} from './helpers';
import { bakuDateString } from '../src/utils/activity.js';
import { parsePeriod, addDays, riskOf, attendancePercent, emptyAttendance, addAttendance } from '../src/utils/ceo-activity.js';

// CEO «Активность студентов»: web / app split of the activity ping + GET /api/admin/ceo/activity(/:studentId).

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); });

const PING = '/api/student/activity/ping';
const today = () => bakuDateString();
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
/** Lets the next ping be credited in full (the server caps pings closer than 45 s). */
const rewind = (studentId: string) => app.prisma.studentActivity.updateMany({
  where: { studentId }, data: { lastPingAt: new Date(Date.now() - 120_000) },
});

async function ceo() {
  const u = await app.prisma.user.create({ data: { name: 'CEO', email: `ceo-${Date.now()}@test.local`, password: 'x', role: 'CEO' } });
  return bearer(app, u.id, 'admin', 'CEO');
}

describe('activity ping: web vs mobile app', () => {
  it('X-Client: mobile → mobileSeconds, otherwise webSeconds; activeSeconds stays the total', async () => {
    const st = await createStudent(app.prisma);
    const h = bearer(app, st.id, 'student');
    const web = await app.inject({ method: 'POST', url: PING, headers: h, payload: { activeSeconds: 50, passiveSeconds: 10, section: 'lesson' } });
    expect(web.json().data.credited).toEqual({ active: 50, passive: 10 });
    await rewind(st.id);
    const mob = await app.inject({ method: 'POST', url: PING, headers: { ...h, ...MOBILE }, payload: { activeSeconds: 40, section: 'lesson' } });
    expect(mob.json().data.credited).toEqual({ active: 40, passive: 0 });

    const row = await app.prisma.studentActivity.findFirstOrThrow({ where: { studentId: st.id } });
    expect(row).toMatchObject({ activeSeconds: 90, passiveSeconds: 10, webSeconds: 60, mobileSeconds: 40 });
    expect(row.lastWebAt).toBeInstanceOf(Date);
    expect(row.lastMobileAt).toBeInstanceOf(Date);
    expect(row.lastMobileAt!.getTime()).toBeGreaterThanOrEqual(row.lastWebAt!.getTime());
  });

  it('a throttled ping credits nothing to either client', async () => {
    const st = await createStudent(app.prisma);
    const h = { ...bearer(app, st.id, 'student'), ...MOBILE };
    await app.inject({ method: 'POST', url: PING, headers: h, payload: { activeSeconds: 60 } });
    const again = await app.inject({ method: 'POST', url: PING, headers: h, payload: { activeSeconds: 60 } });
    expect(again.json().data.throttled).toBe(true);
    const row = await app.prisma.studentActivity.findFirstOrThrow({ where: { studentId: st.id } });
    expect(row).toMatchObject({ activeSeconds: 60, mobileSeconds: 60, webSeconds: 0 });
  });
});

describe('GET /api/admin/ceo/activity', () => {
  async function seed() {
    const { course, lessons } = await createCourse(app.prisma, { lessons: 3 });
    const real = await createStudent(app.prisma, { name: 'Aysel' });
    const lazy = await createStudent(app.prisma, { name: 'Bəxtiyar' });
    const tester = await createStudent(app.prisma, { name: 'QA tester', isTest: true });
    for (const s of [real, lazy, tester]) await enroll(app.prisma, s.id, course.id);
    await openLessonsForUngrouped(app.prisma, course.id, [lessons[0].id, lessons[1].id]);
    await app.prisma.lessonProgress.create({ data: { studentId: real.id, lessonId: lessons[0].id, status: 'COMPLETED', completedAt: new Date() } });
    // a completed lesson that is not opened for the group does not count
    await app.prisma.lessonProgress.create({ data: { studentId: real.id, lessonId: lessons[2].id, status: 'COMPLETED', completedAt: new Date() } });

    const t = today();
    await app.prisma.studentActivity.createMany({
      data: [
        // today: 1 h total, 20 min web + 40 min app
        { studentId: real.id, date: day(t), activeSeconds: 3000, passiveSeconds: 600, webSeconds: 1200, mobileSeconds: 2400, lastPingAt: new Date(), lastWebAt: new Date(Date.now() - 3600_000), lastMobileAt: new Date() },
        // 3 days ago, before the split: 30 min, counted as web
        { studentId: real.id, date: day(addDays(t, -3)), activeSeconds: 1800, passiveSeconds: 0, lastPingAt: new Date(Date.now() - 3 * 86400_000) },
        // 40 days ago: outside 30d
        { studentId: real.id, date: day(addDays(t, -40)), activeSeconds: 7200, passiveSeconds: 0, lastPingAt: new Date(Date.now() - 40 * 86400_000) },
        // the lazy student was last seen 10 days ago
        { studentId: lazy.id, date: day(addDays(t, -10)), activeSeconds: 600, passiveSeconds: 0, lastPingAt: new Date(Date.now() - 10 * 86400_000) },
        { studentId: tester.id, date: day(t), activeSeconds: 9999, passiveSeconds: 0, lastPingAt: new Date() },
      ],
    });

    const quiz = await app.prisma.quiz.create({ data: { courseId: course.id, title: 'Quiz 1', isPublished: true, passingScore: 70 } });
    await app.prisma.quiz.create({ data: { courseId: course.id, title: 'Quiz 2', isPublished: true } });
    await app.prisma.quizAttempt.createMany({
      data: [
        { quizId: quiz.id, studentId: real.id, score: 60, status: 'COMPLETED', completedAt: new Date(Date.now() - 86400_000) },
        { quizId: quiz.id, studentId: real.id, score: 80, status: 'COMPLETED', completedAt: new Date() },
        { quizId: quiz.id, studentId: lazy.id, score: 40, status: 'COMPLETED', completedAt: new Date(Date.now() - 20 * 86400_000) },
      ],
    });
    const past = new Date(Date.now() - 2 * 86400_000);
    const a1 = await app.prisma.assignment.create({ data: { courseId: course.id, title: 'HW 1', dueDate: past, maxScore: 100 } });
    await app.prisma.assignment.create({ data: { courseId: course.id, title: 'HW 2', dueDate: past, maxScore: 100 } });
    await app.prisma.assignment.create({ data: { courseId: course.id, title: 'HW 3', dueDate: new Date(Date.now() + 5 * 86400_000), maxScore: 10 } });
    await app.prisma.assignmentSubmission.create({ data: { assignmentId: a1.id, studentId: real.id, status: 'GRADED', grade: 50, submittedAt: new Date() } });

    // attendance today and yesterday (00:00 UTC and 00:00 Baku conventions), 50 days ago (outside 30d)
    const att = (studentId: string, d: Date, status: 'PRESENT' | 'LATE' | 'ABSENT' | 'EXCUSED') =>
      app.prisma.attendance.create({ data: { studentId, courseId: course.id, date: d, status } });
    await att(real.id, day(t), 'PRESENT');
    await att(real.id, new Date(`${addDays(t, -1)}T00:00:00.000+04:00`), 'LATE');
    await att(real.id, day(addDays(t, -2)), 'ABSENT');
    await att(real.id, day(addDays(t, -4)), 'EXCUSED');
    await att(real.id, day(addDays(t, -50)), 'ABSENT');
    await att(lazy.id, day(t), 'ABSENT');
    await att(lazy.id, day(addDays(t, -1)), 'ABSENT');
    return { course, real, lazy, tester };
  }

  it('aggregates time (web / app), lessons, quizzes, assignments, attendance and risk; test students are hidden', async () => {
    const { real, lazy, tester } = await seed();
    const res = await app.inject({ method: 'GET', url: '/api/admin/ceo/activity?period=30d', headers: await ceo() });
    expect(res.statusCode).toBe(200);
    const { range, summary, students } = res.json().data;
    expect(range).toMatchObject({ period: '30d', to: today(), from: addDays(today(), -29) });
    expect(students.map((s: any) => s.student.id).sort()).toEqual([real.id, lazy.id].sort());
    expect(students.some((s: any) => s.student.id === tester.id)).toBe(false);

    const a = students.find((s: any) => s.student.id === real.id);
    expect(a.time).toMatchObject({
      totalSeconds: 3600 + 1800, activeSeconds: 4800, mobileSeconds: 2400, webSeconds: 1200 + 1800, unsplitSeconds: 1800,
      activeDays: 2, avgMinutesPerDay: 45,
    });
    expect(a.time.lastMobileAt).toBeTruthy();
    expect(a.lessons).toEqual({ opened: 2, completed: 1, percent: 50 });
    expect(a.quizzes).toEqual({ avg: 80, done: 1, passed: 1, total: 2 });
    expect(a.assignments).toEqual({ avg: 50, submitted: 1, total: 3, overdue: 1, pendingReview: 0, optionalTotal: 0, optionalSubmitted: 0 });
    // overall = mean(quiz 80, assignments 50) = 65
    expect(a.overall).toBe(65);
    // 30d: present 1, late 1, absent 1, excused 1 → (1+1)/3
    expect(a.attendance).toMatchObject({ present: 1, late: 1, absent: 1, excused: 1, total: 4, percent: 66.7 });
    expect(a.risk).toEqual({ level: 'medium', reasons: ['attendance'] });
    expect(a.courses).toHaveLength(1);
    expect(a.courses[0]).toMatchObject({ quizzesPassed: 1, assignmentsOverdue: 1, attendance: { percent: 66.7 } });

    const b = students.find((s: any) => s.student.id === lazy.id);
    expect(b.time.totalSeconds).toBe(600);
    expect(b.quizzes).toEqual({ avg: 40, done: 1, passed: 0, total: 2 });
    expect(b.risk.level).toBe('high');
    // 2 overdue assignments: below the «3+ overdue» threshold
    expect(b.assignments.overdue).toBe(2);
    expect(b.risk.reasons).toEqual(['inactive', 'attendance', 'grade']);

    expect(summary).toMatchObject({
      students: 2, activeStudents: 2, totalSeconds: 6000, mobileSeconds: 2400, webSeconds: 3600, unsplitSeconds: 2400, atRisk: 2,
    });
    // all marks: present 1 + late 1 of (1+1+3 absent)
    expect(summary.attendancePercent).toBe(40);
  });

  it('period=7d / all / custom and sort=time', async () => {
    const { real, lazy } = await seed();
    const h = await ceo();
    const week = (await app.inject({ method: 'GET', url: '/api/admin/ceo/activity?period=7d&sort=time', headers: h })).json().data;
    expect(week.students[0].student.id).toBe(real.id);
    expect(week.students.find((s: any) => s.student.id === lazy.id).time.totalSeconds).toBe(0);
    const all = (await app.inject({ method: 'GET', url: '/api/admin/ceo/activity?period=all', headers: h })).json().data;
    expect(all.range.from).toBeNull();
    expect(all.students.find((s: any) => s.student.id === real.id).time.totalSeconds).toBe(5400 + 7200);
    expect(all.students.find((s: any) => s.student.id === real.id).attendance.absent).toBe(2);
    const t = today();
    const custom = (await app.inject({
      method: 'GET', url: `/api/admin/ceo/activity?period=custom&from=${addDays(t, -41)}&to=${addDays(t, -39)}`, headers: h,
    })).json().data;
    expect(custom.students.find((s: any) => s.student.id === real.id).time).toMatchObject({ totalSeconds: 7200, webSeconds: 7200, activeDays: 1 });
  });

  it('search filter; read roles only (EDITOR / student → 403)', async () => {
    await seed();
    const r = (await app.inject({ method: 'GET', url: '/api/admin/ceo/activity?search=ays', headers: await ceo() })).json().data;
    expect(r.students.map((s: any) => s.student.name)).toEqual(['Aysel']);
    const editor = await createAdmin(app.prisma, { role: 'EDITOR' });
    expect((await app.inject({ method: 'GET', url: '/api/admin/ceo/activity', headers: bearer(app, editor.id, 'admin', 'EDITOR') })).statusCode).toBe(403);
    const st = await createStudent(app.prisma);
    expect((await app.inject({ method: 'GET', url: '/api/admin/ceo/activity', headers: bearer(app, st.id, 'student') })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/admin/ceo/activity' })).statusCode).toBe(401);
  });

  it('GET /activity/:studentId: daily series + quizzes, assignments, attendance; test student → 404', async () => {
    const { real, tester } = await seed();
    const h = await ceo();
    const res = await app.inject({ method: 'GET', url: `/api/admin/ceo/activity/${real.id}?period=7d`, headers: h });
    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(d.days).toHaveLength(7);
    const t = today();
    expect(d.days.at(-1)).toMatchObject({ date: t, webSeconds: 1200, mobileSeconds: 2400, totalSeconds: 3600, quizzes: 1, assignments: 1, attendance: 'PRESENT' });
    expect(d.days.find((x: any) => x.date === addDays(t, -3))).toMatchObject({ webSeconds: 1800, mobileSeconds: 0 });
    expect(d.days.find((x: any) => x.date === addDays(t, -1)).attendance).toBe('LATE');
    expect(d.quizzes.find((q: any) => q.title === 'Quiz 1')).toMatchObject({ best: 80, attempts: 2, passed: true, passingScore: 70 });
    expect(d.quizzes.find((q: any) => q.title === 'Quiz 2')).toMatchObject({ best: null, attempts: 0, passed: null });
    expect(d.assignments.map((a: any) => [a.title, a.status, a.overdue])).toEqual([
      ['HW 1', 'GRADED', false], ['HW 2', 'NOT_SUBMITTED', true], ['HW 3', 'NOT_SUBMITTED', false],
    ]);
    expect(d.attendance.map((a: any) => a.status)).toEqual(['EXCUSED', 'ABSENT', 'LATE', 'PRESENT']);
    expect((await app.inject({ method: 'GET', url: `/api/admin/ceo/activity/${tester.id}`, headers: h })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/admin/ceo/activity/nope', headers: h })).statusCode).toBe(404);
  });
});

describe('ceo-activity helpers', () => {
  const now = new Date('2026-11-30T10:00:00Z');
  it('parsePeriod', () => {
    expect(parsePeriod({}, now)).toEqual({ period: '30d', from: '2026-11-01', to: '2026-11-30' });
    expect(parsePeriod({ period: '7d' }, now)).toEqual({ period: '7d', from: '2026-11-24', to: '2026-11-30' });
    expect(parsePeriod({ period: 'all' }, now)).toEqual({ period: 'all', from: null, to: '2026-11-30' });
    expect(parsePeriod({ period: 'custom', from: '2026-11-20', to: '2026-11-10' }, now)).toEqual({ period: 'custom', from: '2026-11-10', to: '2026-11-20' });
    expect(parsePeriod({ period: 'custom', from: '2020-01-01', to: '2030-01-01' }, now)).toEqual({ period: 'custom', from: '2025-11-30', to: '2026-11-30' });
    expect(parsePeriod({ period: 'custom', from: 'bad' }, now).period).toBe('30d');
  });
  it('attendance % ignores excused; risk', () => {
    const a = emptyAttendance();
    addAttendance(a, 'PRESENT', 3); addAttendance(a, 'EXCUSED', 5); addAttendance(a, 'ABSENT', 1);
    expect(attendancePercent(a)).toBe(75);
    expect(attendancePercent(emptyAttendance())).toBeNull();
    expect(riskOf({ lastSeenAt: now, attendancePercent: null, overall: null, overdue: 0 }, now)).toEqual({ level: 'ok', reasons: [] });
    expect(riskOf({ lastSeenAt: null, attendancePercent: 90, overall: 59.9, overdue: 0 }, now).reasons).toEqual(['inactive', 'grade']);
  });
});
