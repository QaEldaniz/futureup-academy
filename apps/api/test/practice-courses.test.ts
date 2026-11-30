import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, buildTestApp, resetDb, createStudent, createCourse, enroll, bearer, openLessonsForDefaultGroup } from './helpers';

// GET /api/quizzes/student/practice/courses — practice test count per enrolled course

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); });

const get = (studentId: string) =>
  app.inject({ method: 'GET', url: '/api/quizzes/student/practice/courses', headers: bearer(app, studentId, 'student') });

describe('GET /api/quizzes/student/practice/courses', () => {
  it('counts published, active practice tests per enrolled course (same set the board lists)', async () => {
    const st = await createStudent(app.prisma);
    const { course: a, lessons } = await createCourse(app.prisma, { lessons: 2 });
    const { course: b } = await createCourse(app.prisma);
    const { course: notMine } = await createCourse(app.prisma);
    await enroll(app.prisma, st.id, a.id);
    await enroll(app.prisma, st.id, b.id);
    await openLessonsForDefaultGroup(app.prisma, a.id, [lessons[0].id]);

    const practice = { kind: 'PRACTICE' as const, category: 'materials', isPublished: true };
    await app.prisma.quiz.createMany({
      data: [
        { courseId: a.id, title: 'P1', ...practice },
        { courseId: a.id, title: 'P2 (open lesson)', ...practice, lessonId: lessons[0].id },
        { courseId: a.id, title: 'P3 (closed lesson)', ...practice, lessonId: lessons[1].id },
        { courseId: a.id, title: 'draft', ...practice, isPublished: false },
        { courseId: a.id, title: 'inactive', ...practice, isActive: false },
        { courseId: a.id, title: 'lesson quiz', isPublished: true },
        { courseId: notMine.id, title: 'other course', ...practice },
      ],
    });

    const res = await get(st.id);
    expect(res.statusCode).toBe(200);
    const rows = res.json().data as Array<{ courseId: string; count: number }>;
    expect(Object.fromEntries(rows.map((r) => [r.courseId, r.count]))).toEqual({ [a.id]: 2, [b.id]: 0 });

    // Matches what the per-course board lists
    const board = await app.inject({
      method: 'GET', url: `/api/quizzes/student/courses/${a.id}/practice`, headers: bearer(app, st.id, 'student'),
    });
    const cats = board.json().data.categories as Record<string, unknown[]>;
    expect(Object.values(cats).reduce((n, l) => n + l.length, 0)).toBe(2);
  });

  it('no enrollments → empty list; other roles are rejected', async () => {
    const st = await createStudent(app.prisma);
    const res = await get(st.id);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual([]);
    const asTeacher = await app.inject({
      method: 'GET', url: '/api/quizzes/student/practice/courses', headers: bearer(app, st.id, 'teacher'),
    });
    expect(asTeacher.statusCode).toBeGreaterThanOrEqual(401);
  });
});
