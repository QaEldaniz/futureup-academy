import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, buildTestApp, resetDb, createStudent, createTeacher, createCourse, enroll, bearer, createAdmin } from './helpers';

// Migration 20261201100000_remove_default_group: re-runs its SQL on legacy data (the migration itself was
// already applied to the empty test database by global-setup) — and checks the API never brings the default group back.

const here = path.dirname(fileURLToPath(import.meta.url));
const SQL = fs.readFileSync(path.resolve(here, '../prisma/migrations/20261201100000_remove_default_group/migration.sql'), 'utf8');
const statements = SQL.split(/^-- statement-break$/m).map((s) => s.trim()).filter(Boolean);

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); });

async function runMigration() {
  for (const st of statements) await app.prisma.$executeRawUnsafe(st);
}

/** Legacy data: course A with a default group (openings, members, exam), course B whose default group had a live lesson. */
async function legacy() {
  const teacher = await createTeacher(app.prisma);
  const a = await createCourse(app.prisma, { lessons: 3, teacherId: teacher.id });
  const b = await createCourse(app.prisma, { lessons: 1, teacherId: teacher.id });
  const defA = await app.prisma.group.create({ data: { id: `default-${a.course.id}`, courseId: a.course.id, name: 'Весь курс (по умолчанию)', isDefault: true } });
  const realA = await app.prisma.group.create({ data: { courseId: a.course.id, name: 'Real' } });
  const defB = await app.prisma.group.create({ data: { id: `default-${b.course.id}`, courseId: b.course.id, name: 'Весь курс (по умолчанию)', isDefault: true } });
  const opened = new Date('2026-11-20T10:00:00Z');
  await app.prisma.groupLesson.createMany({
    data: [
      { groupId: defA.id, lessonId: a.lessons[0].id, position: 1, openedAt: opened, openedById: teacher.id },
      { groupId: defA.id, lessonId: a.lessons[1].id, position: 2, openedAt: opened, openedById: teacher.id },
      { groupId: defA.id, lessonId: a.lessons[2].id, position: 3 }, // closed: not archived
      { groupId: realA.id, lessonId: a.lessons[0].id, position: 1, openedAt: opened },
      { groupId: defB.id, lessonId: b.lessons[0].id, position: 1, openedAt: opened },
    ],
  });
  const exam = await app.prisma.quiz.create({ data: { courseId: a.course.id, title: 'Exam', kind: 'EXAM', isPublished: true } });
  await app.prisma.groupQuizAccess.create({ data: { groupId: defA.id, quizId: exam.id, openedAt: opened } });
  const inDef = await createStudent(app.prisma);
  const inReal = await createStudent(app.prisma);
  const inDefB = await createStudent(app.prisma);
  await enroll(app.prisma, inDef.id, a.course.id, defA.id);
  await enroll(app.prisma, inReal.id, a.course.id, realA.id);
  await enroll(app.prisma, inDefB.id, b.course.id, defB.id);
  await app.prisma.student.update({ where: { id: inDef.id }, data: { groupId: defA.id } }); // legacy column
  const live = await app.prisma.liveSession.create({
    data: { lessonId: b.lessons[0].id, groupId: defB.id, courseId: b.course.id, actorId: teacher.id, actorType: 'teacher', endedAt: new Date() },
  });
  return { teacher, a, b, defA, realA, defB, exam, inDef, inReal, inDefB, live };
}

describe('migration remove_default_group', () => {
  it('archives openings, ungroups members, deletes the default group, keeps one with a live lesson as archive', async () => {
    const d = await legacy();
    await runMigration();

    const openings = await app.prisma.removedDefaultGroupOpening.findMany();
    expect(openings).toHaveLength(3); // the closed lesson of A is not archived
    expect(openings.map((o) => [o.courseId, o.lessonId, o.groupId, o.position])).toEqual(expect.arrayContaining([
      [d.a.course.id, d.a.lessons[0].id, d.defA.id, 1],
      [d.a.course.id, d.a.lessons[1].id, d.defA.id, 2],
      [d.b.course.id, d.b.lessons[0].id, d.defB.id, 1],
    ]));
    expect(openings.find((o) => o.lessonId === d.a.lessons[0].id)?.openedById).toBe(d.teacher.id);
    expect(await app.prisma.removedDefaultGroupExamOpening.findMany()).toMatchObject([{ courseId: d.a.course.id, quizId: d.exam.id, groupId: d.defA.id }]);

    // default group of A: deleted with its rows; the real group is untouched
    expect(await app.prisma.group.findUnique({ where: { id: d.defA.id } })).toBeNull();
    expect(await app.prisma.groupLesson.count({ where: { groupId: d.defA.id } })).toBe(0);
    expect(await app.prisma.groupQuizAccess.count({ where: { groupId: d.defA.id } })).toBe(0);
    expect(await app.prisma.groupLesson.count({ where: { groupId: d.realA.id, openedAt: { not: null } } })).toBe(1);
    const scDef = await app.prisma.studentCourse.findUnique({ where: { studentId_courseId: { studentId: d.inDef.id, courseId: d.a.course.id } } });
    expect(scDef?.groupId).toBeNull();
    expect((await app.prisma.student.findUnique({ where: { id: d.inDef.id } }))?.groupId).toBeNull();
    const scReal = await app.prisma.studentCourse.findUnique({ where: { studentId_courseId: { studentId: d.inReal.id, courseId: d.a.course.id } } });
    expect(scReal?.groupId).toBe(d.realA.id);

    // default group of B had a live session: kept, renamed, no longer default; the live session survives
    const archived = await app.prisma.group.findUnique({ where: { id: d.defB.id } });
    expect(archived).toMatchObject({ name: 'Архив (бывшая группа по умолчанию)', isDefault: false });
    expect(await app.prisma.liveSession.count({ where: { id: d.live.id } })).toBe(1);
    const scB = await app.prisma.studentCourse.findUnique({ where: { studentId_courseId: { studentId: d.inDefB.id, courseId: d.b.course.id } } });
    expect(scB?.groupId).toBeNull();
    expect(await app.prisma.group.count({ where: { isDefault: true } })).toBe(0);
  });

  it('is idempotent: a second run changes nothing', async () => {
    const d = await legacy();
    await runMigration();
    const snap = async () => ({
      groups: await app.prisma.group.findMany({ orderBy: { id: 'asc' } }),
      openings: await app.prisma.removedDefaultGroupOpening.findMany({ orderBy: { lessonId: 'asc' } }),
      exams: await app.prisma.removedDefaultGroupExamOpening.findMany(),
      enrollments: await app.prisma.studentCourse.findMany({ orderBy: { studentId: 'asc' }, select: { studentId: true, groupId: true } }),
    });
    const first = await snap();
    await runMigration();
    expect(await snap()).toEqual(first);
    expect(first.groups.map((g) => g.id).sort()).toEqual([d.realA.id, d.defB.id].sort());
  });

  it('a database without default groups is left as it is', async () => {
    const { course } = await createCourse(app.prisma, { lessons: 1 });
    const g = await app.prisma.group.create({ data: { courseId: course.id, name: 'G' } });
    await runMigration();
    expect(await app.prisma.group.findMany()).toMatchObject([{ id: g.id, name: 'G', isDefault: false }]);
    expect(await app.prisma.removedDefaultGroupOpening.count()).toBe(0);
  });
});

describe('API after the migration: the default group never comes back', () => {
  it('teacher + admin group lists exclude default groups and do not create one', async () => {
    const d = await legacy();
    // a stray default row (e.g. written by an old process during deploy) must stay invisible
    const h = bearer(app, d.teacher.id, 'teacher');
    const teacherList = await app.inject({ method: 'GET', url: `/api/teacher/courses/${d.a.course.id}/lesson-groups`, headers: h });
    expect(teacherList.statusCode).toBe(200);
    expect(teacherList.json().data.map((g: { id: string }) => g.id)).toEqual([d.realA.id]);
    expect((await app.inject({ method: 'GET', url: `/api/teacher/courses/${d.a.course.id}/lesson-groups/${d.defA.id}`, headers: h })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/teacher/courses/${d.a.course.id}/lesson-groups/default`, headers: h })).statusCode).toBe(404);

    const admin = await createAdmin(app.prisma);
    const ah = bearer(app, admin.id, 'admin', 'ADMIN');
    const adminList = await app.inject({ method: 'GET', url: `/api/admin/groups/courses/${d.a.course.id}`, headers: ah });
    expect(adminList.statusCode).toBe(200);
    expect(adminList.json().data.groups.map((g: { id: string }) => g.id)).toEqual([d.realA.id]);
    // inDef sits in the (legacy) default group → counted as without a group
    expect(adminList.json().data.ungrouped).toEqual({ studentCount: 1, activeStudentCount: 1 });

    const live = await app.inject({ method: 'GET', url: `/api/live/lessons/${d.a.lessons[0].id}/view`, headers: h });
    expect(live.statusCode).toBe(200);
    expect(live.json().data.groups.map((g: { id: string }) => g.id)).toEqual([d.realA.id]);

    const ungrouped = await app.inject({ method: 'GET', url: `/api/admin/groups/courses/${d.a.course.id}/enrollments?groupId=none`, headers: ah });
    expect(ungrouped.json().data).toMatchObject([{ id: d.inDef.id, groupId: null, noGroup: true }]);

    // creating a group never makes a default one, even when asked to
    const created = await app.inject({ method: 'POST', url: `/api/admin/groups/courses/${d.b.course.id}`, headers: ah, payload: { name: 'New', isDefault: true } });
    expect(created.statusCode).toBe(201);
    expect(created.json().data.isDefault).toBe(false);
    expect(await app.prisma.group.count({ where: { courseId: d.b.course.id, isDefault: true } })).toBe(1); // only the legacy row
  });

  it('admin assigns a student without a group and can remove them again ("none")', async () => {
    const d = await legacy();
    const admin = await createAdmin(app.prisma);
    const ah = bearer(app, admin.id, 'admin', 'ADMIN');
    const put = await app.inject({ method: 'PUT', url: `/api/admin/groups/courses/${d.a.course.id}/students/${d.inDef.id}`, headers: ah, payload: { groupId: d.realA.id } });
    expect(put.statusCode).toBe(200);
    const sh = bearer(app, d.inDef.id, 'student');
    const lesson = await app.inject({ method: 'GET', url: `/api/student/courses/${d.a.course.id}/lessons/${d.a.lessons[0].id}`, headers: sh });
    expect(lesson.statusCode).toBe(200); // opened for the real group
    const back = await app.inject({ method: 'POST', url: `/api/admin/groups/courses/${d.a.course.id}/move`, headers: ah, payload: { studentIds: [d.inDef.id], toGroupId: 'none' } });
    expect(back.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/api/student/courses/${d.a.course.id}/lessons/${d.a.lessons[0].id}`, headers: sh })).statusCode).toBe(403);
    // a legacy default group id is not a valid target
    const bad = await app.inject({ method: 'PUT', url: `/api/admin/groups/courses/${d.a.course.id}/students/${d.inDef.id}`, headers: ah, payload: { groupId: d.defA.id } });
    expect(bad.statusCode).toBe(404);
  });
});
