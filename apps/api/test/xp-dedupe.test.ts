import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  App, buildTestApp, resetDb, createStudent, createTeacher, createCourse, enroll, bearer, openLessonsForDefaultGroup,
} from './helpers';
import { awardXP } from '../src/utils/gamification.js';
import { habitView } from '../src/utils/habit.js';

// Review-4: XP once per source (no XP / freeze farming).

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); });

/** XP is granted in the background after the response: wait until the condition holds (or time out). */
async function eventually(check: () => Promise<boolean>, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('condition not reached');
}
const xpOf = async (id: string) => (await app.prisma.student.findUnique({ where: { id } }))!.xpTotal;
const settle = () => new Promise((r) => setTimeout(r, 300));

async function lessonSetup() {
  const st = await createStudent(app.prisma);
  const { course, lessons } = await createCourse(app.prisma, { lessons: 1 });
  await enroll(app.prisma, st.id, course.id);
  await openLessonsForDefaultGroup(app.prisma, course.id, [lessons[0].id]);
  const url = `/api/student/courses/${course.id}/lessons/${lessons[0].id}/progress`;
  const post = (status: string) => app.inject({ method: 'POST', url, headers: bearer(app, st.id, 'student'), payload: { status } });
  return { st, post };
}

describe('lesson completion', () => {
  it('20 repeated COMPLETED POSTs → XP once, one celebration, no freeze', async () => {
    const { st, post } = await lessonSetup();
    await habitView(app.prisma, st.id);
    const celebrations = [];
    for (let i = 0; i < 20; i++) {
      const res = await post('COMPLETED');
      expect(res.statusCode).toBe(200);
      if (res.json().data.celebration) celebrations.push(res.json().data.celebration);
    }
    await eventually(async () => (await xpOf(st.id)) === 10);
    await settle();
    expect(await xpOf(st.id)).toBe(10);
    expect(celebrations).toHaveLength(1);
    expect(celebrations[0]).toMatchObject({ xpAwarded: 10, totalXp: 10 });
    expect(await app.prisma.xPTransaction.count({ where: { studentId: st.id } })).toBe(1);
    const h = await habitView(app.prisma, st.id);
    expect(h.freezes).toBe(0);
    expect(h.today.lessonsCompleted).toBe(1);
  });

  it('toggling COMPLETED → IN_PROGRESS → COMPLETED pays nothing the second time', async () => {
    const { st, post } = await lessonSetup();
    expect((await post('COMPLETED')).json().data.celebration).toBeDefined();
    await post('IN_PROGRESS');
    expect((await post('COMPLETED')).json().data.celebration).toBeUndefined();
    await settle();
    expect(await xpOf(st.id)).toBe(10);
    expect((await habitView(app.prisma, st.id)).today.lessonsCompleted).toBe(1);
  });

  it('5 concurrent COMPLETED POSTs → exactly one first completion', async () => {
    const { st, post } = await lessonSetup();
    const all = await Promise.all([1, 2, 3, 4, 5].map(() => post('COMPLETED')));
    expect(all.filter((r) => r.json().data.celebration)).toHaveLength(1);
    await settle();
    expect(await xpOf(st.id)).toBe(10);
  });
});

describe('awardXP once per source', () => {
  it('quiz retake / concurrent duplicates pay once; other reasons still add up', async () => {
    const st = await createStudent(app.prisma);
    expect(await awardXP(st.id, 20, 'quiz_completed', 'quiz-1')).toBe(true);
    expect(await awardXP(st.id, 20, 'quiz_completed', 'quiz-1')).toBe(false);
    const both = await Promise.all([awardXP(st.id, 30, 'quiz_high_score', 'quiz-1'), awardXP(st.id, 30, 'quiz_high_score', 'quiz-1')]);
    expect(both.filter(Boolean)).toHaveLength(1);
    expect(await awardXP(st.id, 20, 'quiz_completed', 'quiz-2')).toBe(true);
    expect(await awardXP(st.id, 5, 'attendance_present', 'course-1')).toBe(true);
    expect(await awardXP(st.id, 5, 'attendance_present', 'course-1')).toBe(true);
    expect(await xpOf(st.id)).toBe(20 + 30 + 20 + 5 + 5);
  });

  it('a legacy row without dedupeKey also blocks the repeat', async () => {
    const st = await createStudent(app.prisma);
    await app.prisma.xPTransaction.create({ data: { studentId: st.id, amount: 15, reason: 'assignment_submitted', sourceId: 'a-1' } });
    expect(await awardXP(st.id, 15, 'assignment_submitted', 'a-1')).toBe(false);
  });

  it('assignment resubmit after RETURNED → submit XP only once', async () => {
    const teacher = await createTeacher(app.prisma);
    const st = await createStudent(app.prisma);
    const { course } = await createCourse(app.prisma, { teacherId: teacher.id });
    await enroll(app.prisma, st.id, course.id);
    const a = await app.prisma.assignment.create({ data: { courseId: course.id, teacherId: teacher.id, title: 'Essay' } });
    const submit = () => app.inject({
      method: 'POST', url: `/api/assignments/student/courses/${course.id}/${a.id}/submit`, headers: bearer(app, st.id, 'student'), payload: { text: 'v' },
    });
    expect((await submit()).statusCode).toBe(201);
    await eventually(async () => (await xpOf(st.id)) === 15);
    const sub = await app.prisma.assignmentSubmission.findFirstOrThrow({ where: { studentId: st.id } });
    await app.inject({
      method: 'PUT', url: `/api/assignments/submissions/${sub.id}/grade`, headers: bearer(app, teacher.id, 'teacher'),
      payload: { status: 'RETURNED', feedback: 'again' },
    });
    expect((await submit()).statusCode).toBe(201);
    await settle();
    expect(await xpOf(st.id)).toBe(15);
  });
});
