import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  App, buildTestApp, resetDb, createStudent, createTeacher, createCourse, enroll, bearer, openLessonsForDefaultGroup,
} from './helpers';
import { installFakePush } from './push-fake';
import { parseHabitPatch, habitView, recordStudy, updateHabit } from '../src/utils/habit.js';
import { runAssignmentDueJob } from '../src/utils/course-events.js';

// Review-11: smaller fixes.

let app: App;
beforeAll(async () => { app = await buildTestApp(); installFakePush(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); });

const baku = (dayOffset: number, hh: number) => new Date(Date.UTC(2026, 10, 2 + dayOffset, hh - 4));

describe('dailyGoal type: prototype keys', () => {
  it.each(['constructor', '__proto__', 'toString', 'hasOwnProperty'])('%s → INVALID_DAILY_GOAL (not a 500)', (type) => {
    expect(parseHabitPatch({ dailyGoal: { type, value: 1 } }, '2026-11-30')).toEqual({ error: 'INVALID_DAILY_GOAL' });
  });

  it('HTTP: 400, and a valid type still works', async () => {
    const st = await createStudent(app.prisma);
    const h = bearer(app, st.id, 'student');
    const bad = await app.inject({ method: 'PUT', url: '/api/student/habit', headers: h, payload: { dailyGoal: { type: 'constructor', value: 1 } } });
    expect(bad.statusCode).toBe(400);
    const ok = await app.inject({ method: 'PUT', url: '/api/student/habit', headers: h, payload: { dailyGoal: { type: 'lessons', value: 1 } } });
    expect(ok.statusCode).toBe(200);
  });
});

describe('last7 of settled days = what was counted', () => {
  it('lowering the goal later does not repaint a settled missed day as met; today follows the new goal', async () => {
    const st = await createStudent(app.prisma);
    await habitView(app.prisma, st.id, baku(0, 7));
    await recordStudy(app.prisma, st.id, { seconds: 6 * 60 }, baku(0, 10)); // 6 min < 10: not met
    await recordStudy(app.prisma, st.id, { seconds: 6 * 60 }, baku(1, 10)); // day 1 so far: 6 min
    const v = await updateHabit(app.prisma, st.id, { dailyGoal: { type: 'minutes', value: 5 } }, baku(1, 11));
    expect(v.last7.find((d) => d.date === '2026-11-02')?.goalMet).toBe(false); // settled with the old goal
    expect(v.today).toMatchObject({ date: '2026-11-03', goalMet: true });
    expect(v.streak).toBe(1);
  });
});

describe('activity ping: only study sections count toward the goal', () => {
  it.each([['lesson', 1], ['quiz', 1], ['assignment', 1], ['practice', 1], ['other', 0], ['dashboard', 0], ['banana', 0]])(
    'section %s → %i minute(s)', async (section, minutes) => {
      const st = await createStudent(app.prisma);
      const h = bearer(app, st.id, 'student');
      const res = await app.inject({ method: 'POST', url: '/api/student/activity/ping', headers: h, payload: { activeSeconds: 60, section } });
      expect(res.statusCode).toBe(200);
      expect(res.json().data.credited.active).toBe(60); // time on site is still logged
      const d = (await app.inject({ method: 'GET', url: '/api/student/habit', headers: h })).json().data;
      expect(d.today.minutes).toBe(minutes);
    },
  );
});

describe('ASSIGNMENT_DUE with group access in one pass', () => {
  it('lesson assignment: students whose group has the lesson open get it, others do not', async () => {
    const teacher = await createTeacher(app.prisma);
    const { course, lessons } = await createCourse(app.prisma, { lessons: 1, teacherId: teacher.id });
    const group = await app.prisma.group.create({ data: { courseId: course.id, name: 'Closed group' } });
    const openSt = await createStudent(app.prisma);
    const closedSt = await createStudent(app.prisma);
    await enroll(app.prisma, openSt.id, course.id);
    await enroll(app.prisma, closedSt.id, course.id, group.id);
    await openLessonsForDefaultGroup(app.prisma, course.id, [lessons[0].id]);
    const now = new Date();
    await app.prisma.assignment.create({ data: { courseId: course.id, title: 'L1 homework', lessonId: lessons[0].id, dueDate: new Date(now.getTime() + 3600_000) } });
    expect(await runAssignmentDueJob(app.prisma, now)).toBe(1);
    expect(await app.prisma.notification.count({ where: { userId: openSt.id, type: 'ASSIGNMENT_DUE' } })).toBe(1);
    expect(await app.prisma.notification.count({ where: { userId: closedSt.id } })).toBe(0);
  });
});
