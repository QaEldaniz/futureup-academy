import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, buildTestApp, resetDb, createStudent, createTeacher, createCourse, enroll, bearer } from './helpers';

// Review-13: re-submission keeps the previous file unless fileUrl is sent explicitly.

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); });

async function setup() {
  const teacher = await createTeacher(app.prisma);
  const st = await createStudent(app.prisma);
  const { course } = await createCourse(app.prisma, { teacherId: teacher.id });
  await enroll(app.prisma, st.id, course.id);
  const a = await app.prisma.assignment.create({ data: { courseId: course.id, teacherId: teacher.id, title: 'Essay' } });
  const submit = (payload: object) => app.inject({
    method: 'POST', url: `/api/assignments/student/courses/${course.id}/${a.id}/submit`, headers: bearer(app, st.id, 'student'), payload,
  });
  const sub = () => app.prisma.assignmentSubmission.findFirstOrThrow({ where: { studentId: st.id } });
  return { submit, sub };
}
const FILE = 'https://drive.google.com/file/d/abc/view';

describe('POST …/submit (re-submission)', () => {
  it('fileUrl omitted → the previous file is kept, the text is updated', async () => {
    const { submit, sub } = await setup();
    expect((await submit({ fileUrl: FILE, text: 'v1' })).statusCode).toBe(201);
    expect((await submit({ text: 'v2' })).statusCode).toBe(201);
    expect(await sub()).toMatchObject({ fileUrl: FILE, text: 'v2' });
  });

  it('fileUrl: null (or "") → the file is removed', async () => {
    const { submit, sub } = await setup();
    await submit({ fileUrl: FILE, text: 'v1' });
    expect((await submit({ fileUrl: null, text: 'v2' })).statusCode).toBe(201);
    expect((await sub()).fileUrl).toBeNull();
    await submit({ fileUrl: FILE, text: 'v3' });
    await submit({ fileUrl: '', text: 'v4' });
    expect((await sub()).fileUrl).toBeNull();
  });

  it('only the kept file counts as content; nothing at all → 400 EMPTY', async () => {
    const { submit } = await setup();
    expect((await submit({})).json().code).toBe('EMPTY');
    await submit({ fileUrl: FILE });
    expect((await submit({})).statusCode).toBe(201); // the kept file is the content
    expect((await submit({ fileUrl: null })).json().code).toBe('EMPTY');
  });
});
