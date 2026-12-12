import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The AI client is mocked: no real API call is ever made from the tests.
const aiCreate = vi.fn();
vi.mock('../src/utils/claude.js', async (orig) => {
  const real = await orig<typeof import('../src/utils/claude.js')>();
  return { ...real, getClaudeClient: () => ({ messages: { create: aiCreate } }) };
});

import {
  App, buildTestApp, resetDb, createStudent, createCourse, createTeacher, createAdmin, enroll, bearer, randomIp,
} from './helpers';
import { studentAccess } from '../src/utils/lesson-access.js';
import { moduleOfExam, moduleOfLessonNumber, paceOf } from '../src/utils/self-paced.js';
import { runAssignmentDueJob } from '../src/utils/course-events.js';
import {
  gradeSubmission, googleExportUrl, maskPersonal, parseVerdict, setHostResolver, runAiGradingJob,
} from '../src/services/ai-grading.js';

// Self-paced groups: per-student sequential unlock, module exams, no deadlines, isolation from the teacher,
// AI grading of assignments, soloNote. Teacher-led groups must behave exactly as before.

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => {
  await resetDb(app.prisma);
  aiCreate.mockReset();
  process.env.ANTHROPIC_API_KEY = 'test-key-not-used';
  setHostResolver(async () => ['93.184.216.34']);
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.AI_GRADING_DAILY_LIMIT;
  setHostResolver(null);
});

const DAY = 86400_000;
/** Distinct client IPs: the global per-IP limit (100/min) is not what these tests are about. */
const inj = (o: Parameters<App['inject']>[0] & object) => app.inject({ remoteAddress: randomIp(), ...(o as object) } as never);
const OPTS = [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }];

/**
 * QA-like course: lessons 1.1 (quiz), 1.2 (required assignment + optional one), 1.3 (nothing: mark done),
 * 2.1 (quiz); exams «Экзамен модуля 1» / «Экзамен модуля 2». A self-paced group with two students and a
 * teacher-led group «Поток 1» (lessons 1.1–1.2 opened by the teacher) with one student.
 */
async function seed() {
  const teacher = await createTeacher(app.prisma);
  const admin = await createAdmin(app.prisma);
  const { course, lessons } = await createCourse(app.prisma, { lessons: 4, teacherId: teacher.id });
  const codes = ['1.1', '1.2', '1.3', '2.1'];
  for (const [i, l] of lessons.entries()) {
    await app.prisma.lesson.update({ where: { id: l.id }, data: { teacherGuide: `<!-- qa-import:${codes[i]} -->\nплан` } });
  }
  const mkQuiz = async (lessonId: string | null, title: string, kind: 'LESSON' | 'EXAM' = 'LESSON') => {
    const quiz = await app.prisma.quiz.create({
      data: { courseId: course.id, lessonId, title, kind, isPublished: true, maxAttempts: 0, passingScore: 70, showResults: true },
    });
    await app.prisma.quizQuestion.create({ data: { quizId: quiz.id, type: 'MULTIPLE_CHOICE', question: '1?', options: OPTS, correctAnswer: ['a'], points: 1, order: 0 } });
    await app.prisma.quizQuestion.create({ data: { quizId: quiz.id, type: 'MULTIPLE_CHOICE', question: '2?', options: OPTS, correctAnswer: ['b'], points: 1, order: 1 } });
    return quiz;
  };
  const quiz11 = await mkQuiz(lessons[0].id, 'Квиз 1.1');
  const quiz21 = await mkQuiz(lessons[3].id, 'Квиз 2.1');
  const exam1 = await mkQuiz(null, 'Экзамен модуля 1. Теория тестирования', 'EXAM');
  const exam2 = await mkQuiz(null, 'Экзамен модуля 2. Веб', 'EXAM');
  const assignment = await app.prisma.assignment.create({
    data: {
      courseId: course.id, lessonId: lessons[1].id, teacherId: teacher.id, title: '1.2 · Мой скиллсет',
      description: 'Сделайте таблицу.\n\nКритерии оценки (100 баллов):\n- полнота — 50\n- аргументация — 50',
      dueDate: new Date(Date.now() - DAY), // a past deadline: never applies to self-paced students
      soloNote: 'Сделайте работу за себя и за «коллегу».',
    },
  });
  const optional = await app.prisma.assignment.create({
    data: { courseId: course.id, lessonId: lessons[1].id, title: 'Доп. задание', isOptional: true },
  });

  const sp = await app.prisma.group.create({ data: { courseId: course.id, name: 'QA — самостоятельно', selfPaced: true } });
  const led = await app.prisma.group.create({ data: { courseId: course.id, name: 'QA — поток 1' } });
  const a = await createStudent(app.prisma, { name: 'Self A' });
  const b = await createStudent(app.prisma, { name: 'Self B' });
  const c = await createStudent(app.prisma, { name: 'Led C' });
  await enroll(app.prisma, a.id, course.id, sp.id);
  await enroll(app.prisma, b.id, course.id, sp.id);
  await enroll(app.prisma, c.id, course.id, led.id);

  const th = bearer(app, teacher.id, 'teacher');
  const ah = bearer(app, admin.id, 'admin', 'ADMIN');
  // the teacher opens 1.1 and 1.2 for the teacher-led group (sets deadlines as before)
  const open = await inj({
    method: 'POST', url: `/api/teacher/courses/${course.id}/lesson-groups/${led.id}/open`, headers: th, payload: { lessonIds: [lessons[0].id, lessons[1].id] },
  });
  expect(open.statusCode).toBe(200);
  return { teacher, admin, course, lessons, quiz11, quiz21, exam1, exam2, assignment, optional, sp, led, a, b, c, th, ah };
}

const sh = (id: string) => bearer(app, id, 'student');
async function passQuiz(courseId: string, quizId: string, studentId: string, right = true) {
  const start = await inj({ method: 'POST', url: `/api/quizzes/student/courses/${courseId}/${quizId}/start`, headers: sh(studentId) });
  expect(start.statusCode).toBe(201);
  const attempt = start.json().data.attempt;
  const qs = await app.prisma.quizQuestion.findMany({ where: { quizId }, orderBy: { order: 'asc' } });
  for (const q of qs) {
    const ans = right ? (q.correctAnswer as string[]) : ['z'];
    await inj({ method: 'POST', url: `/api/quizzes/student/attempts/${attempt.id}/answer`, headers: sh(studentId), payload: { questionId: q.id, answer: ans } });
  }
  const done = await inj({ method: 'POST', url: `/api/quizzes/student/attempts/${attempt.id}/complete`, headers: sh(studentId), payload: {} });
  expect(done.statusCode).toBe(200);
  return done.json().data;
}
const submit = (courseId: string, assignmentId: string, studentId: string, payload: Record<string, unknown>) =>
  inj({ method: 'POST', url: `/api/assignments/student/courses/${courseId}/${assignmentId}/submit`, headers: sh(studentId), payload });
const openIds = async (studentId: string, courseId: string) => [...(await studentAccess(app.prisma, studentId, courseId)).openIds];

describe('pure helpers', () => {
  it('modules of lessons and exams', () => {
    expect(moduleOfLessonNumber('2.5')).toBe('2');
    expect(moduleOfLessonNumber('2.18–2.19')).toBe('2');
    expect(moduleOfLessonNumber('7')).toBeNull();
    expect(moduleOfExam({ title: 'Экзамен модуля 1. Теория тестирования' })).toBe('1');
    expect(moduleOfExam({ title: 'Модуль 3: экзамен' })).toBe('3');
    expect(moduleOfExam({ title: '2-ci modul üzrə imtahan' })).toBe('2');
    expect(moduleOfExam({ title: 'Module 4 exam' })).toBe('4');
    expect(moduleOfExam({ title: 'Итоговый экзамен', description: 'Банк вопросов по урокам 4.1–4.14' })).toBe('4');
    expect(moduleOfExam({ title: 'Итоговый экзамен' })).toBeNull();
  });

  it('recommended pace', () => {
    const now = new Date();
    expect(paceOf(new Date(now.getTime() - 14 * DAY), 2, 80, now)).toMatchObject({ lessonsPerWeek: 3, expected: 6, completed: 2, status: 'behind' });
    expect(paceOf(new Date(now.getTime() - 7 * DAY), 3, 80, now)).toMatchObject({ expected: 3, status: 'on_track' });
    expect(paceOf(now, 0, 80, now)).toMatchObject({ expected: 1, status: 'on_track' });
  });

  it('AI grading helpers', () => {
    expect(googleExportUrl('https://docs.google.com/document/d/1AbCdEfGhIjKlMn/edit?usp=sharing')?.url)
      .toBe('https://docs.google.com/document/d/1AbCdEfGhIjKlMn/export?format=txt');
    expect(googleExportUrl('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/edit#gid=42')?.url)
      .toBe('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/export?format=csv&gid=42');
    expect(googleExportUrl('https://docs.google.com/presentation/d/1AbCdEfGhIjKlMn/edit')?.url)
      .toBe('https://docs.google.com/presentation/d/1AbCdEfGhIjKlMn/export/txt');
    expect(googleExportUrl('https://trello.com/b/xyz')).toBeNull();
    expect(maskPersonal('пишите ivan.petrov@mail.ru или +994 50 123 45 67, баг №12345')).toBe('пишите [email] или [телефон], баг №12345');
    expect(parseVerdict('```json\n{"score": 85, "feedback": "Хорошая работа, но…", "criteria": [{"name":"a","max":50,"given":60,"comment":""}], "needsRevision": false}\n```'))
      .toMatchObject({ score: 85, criteria: [{ given: 50 }] });
    expect(parseVerdict('{"score": 150, "feedback": "Отличная работа, всё сделано", "criteria": [], "needsRevision": false}')).toBeNull();
    expect(parseVerdict('{"score": 80, "feedback": "Отличная работа, всё сделано", "criteria": []}')).toBeNull();
    expect(parseVerdict('не JSON')).toBeNull();
  });
});

describe('sequential unlock per student', () => {
  it('opens the first lesson, then the next one only when the previous is done; students do not unlock for each other', async () => {
    const s = await seed();
    const [l11, l12, l13, l21] = s.lessons.map((l) => l.id);
    expect(await openIds(s.a.id, s.course.id)).toEqual([l11]);
    expect(await openIds(s.b.id, s.course.id)).toEqual([l11]);
    // nothing was written to the group's GroupLesson rows
    expect(await app.prisma.groupLesson.count({ where: { groupId: s.sp.id, openedAt: { not: null } } })).toBe(0);

    // failing the quiz (0 %) does not unlock
    await passQuiz(s.course.id, s.quiz11.id, s.a.id, false);
    expect(await openIds(s.a.id, s.course.id)).toEqual([l11]);
    // passing (100 %) unlocks 1.2 for A only, with a bell notification
    await passQuiz(s.course.id, s.quiz11.id, s.a.id, true);
    expect(await openIds(s.a.id, s.course.id)).toEqual([l11, l12]);
    expect(await openIds(s.b.id, s.course.id)).toEqual([l11]);
    expect(await app.prisma.notification.count({ where: { userId: s.a.id, type: 'COURSE_UPDATE' } })).toBe(1);

    // 1.2: the optional assignment does not gate, the required one does (handed in → 1.3)
    const opt = await submit(s.course.id, s.optional.id, s.a.id, { text: 'доп' });
    expect(opt.statusCode).toBe(201);
    expect(await openIds(s.a.id, s.course.id)).toEqual([l11, l12]);
    const res = await submit(s.course.id, s.assignment.id, s.a.id, { text: 'моя работа' });
    expect(res.statusCode).toBe(201);
    expect(res.json().data.status).toBe('SUBMITTED'); // never LATE: no deadlines
    expect(await openIds(s.a.id, s.course.id)).toEqual([l11, l12, l13]);

    // 1.3 has no quiz / assignment: «mark as done» unlocks 2.1
    const mark = await inj({ method: 'POST', url: `/api/student/courses/${s.course.id}/lessons/${l13}/progress`, headers: sh(s.a.id), payload: { status: 'COMPLETED' } });
    expect(mark.statusCode).toBe(200);
    expect(await openIds(s.a.id, s.course.id)).toEqual([l11, l12, l13, l21]);

    // a locked lesson stays locked for B
    const locked = await inj({ method: 'GET', url: `/api/student/courses/${s.course.id}/lessons/${l12}`, headers: sh(s.b.id) });
    expect(locked.statusCode).toBe(403);
  });

  it('module exam opens when the module is complete (per student); the other module exam stays closed', async () => {
    const s = await seed();
    const [, l12, l13] = s.lessons.map((l) => l.id);
    await passQuiz(s.course.id, s.quiz11.id, s.a.id);
    await submit(s.course.id, s.assignment.id, s.a.id, { text: 'работа' });
    let acc = await studentAccess(app.prisma, s.a.id, s.course.id);
    expect(acc.openQuizIds.has(s.exam1.id)).toBe(false); // 1.3 not done yet
    await inj({ method: 'POST', url: `/api/student/courses/${s.course.id}/lessons/${l13}/progress`, headers: sh(s.a.id), payload: { status: 'COMPLETED' } });
    acc = await studentAccess(app.prisma, s.a.id, s.course.id);
    expect(acc.openQuizIds.has(s.exam1.id)).toBe(true);
    expect(acc.openQuizIds.has(s.exam2.id)).toBe(false);
    expect((await studentAccess(app.prisma, s.b.id, s.course.id)).openQuizIds.size).toBe(0);
    // the exam can be started by A, not by B
    const startA = await inj({ method: 'POST', url: `/api/quizzes/student/courses/${s.course.id}/${s.exam1.id}/start`, headers: sh(s.a.id) });
    expect(startA.statusCode).toBe(201);
    const startB = await inj({ method: 'POST', url: `/api/quizzes/student/courses/${s.course.id}/${s.exam1.id}/start`, headers: sh(s.b.id) });
    expect(startB.statusCode).toBe(403);
    expect(l12).toBeTruthy();
  });

  it('no deadlines, no overdue, no ASSIGNMENT_DUE for self-paced students; pace hint on the course list', async () => {
    const s = await seed();
    await passQuiz(s.course.id, s.quiz11.id, s.a.id);
    // the assignment's own dueDate is within 24 h now
    await app.prisma.assignment.update({ where: { id: s.assignment.id }, data: { dueDate: new Date(Date.now() + 3600_000) } });
    const list = await inj({ method: 'GET', url: `/api/assignments/student/courses/${s.course.id}`, headers: sh(s.a.id) });
    const item = list.json().data.find((x: any) => x.id === s.assignment.id);
    expect(item).toMatchObject({ dueDate: null, ownDueDate: null, isOverdue: false, selfPaced: true, soloNote: 'Сделайте работу за себя и за «коллегу».' });
    await runAssignmentDueJob(app.prisma);
    expect(await app.prisma.notification.count({ where: { userId: s.a.id, type: 'ASSIGNMENT_DUE' } })).toBe(0);
    // the teacher-led student is reminded as before
    expect(await app.prisma.notification.count({ where: { userId: s.c.id, type: 'ASSIGNMENT_DUE' } })).toBe(1);

    const courses = await inj({ method: 'GET', url: '/api/student/courses', headers: sh(s.a.id) });
    expect(courses.json().data[0]).toMatchObject({ selfPaced: true, pace: { lessonsPerWeek: 3 } });
    const me = await inj({ method: 'GET', url: '/api/student/me', headers: sh(s.a.id) });
    expect(me.json().data).toMatchObject({ selfPacedOnly: true, selfPacedCourseIds: [s.course.id] });
    const meC = await inj({ method: 'GET', url: '/api/student/me', headers: sh(s.c.id) });
    expect(meC.json().data.selfPacedOnly).toBe(false);
  });
});

describe('teacher-led groups are unchanged (regression)', () => {
  it('teacher opening, deadlines, LATE, soloNote hidden, teacher notified', async () => {
    const s = await seed();
    const [l11, l12] = s.lessons.map((l) => l.id);
    const acc = await studentAccess(app.prisma, s.c.id, s.course.id);
    expect(acc.selfPaced).toBeUndefined();
    expect([...acc.openIds]).toEqual([l11, l12]);
    expect(acc.ordered.find((r) => r.lessonId === l11)!.dueAt).toBeInstanceOf(Date); // default 7-day deadline
    // passing a quiz never opens anything for a teacher-led group
    await passQuiz(s.course.id, s.quiz11.id, s.c.id);
    expect(await openIds(s.c.id, s.course.id)).toEqual([l11, l12]);
    expect(await app.prisma.studentLessonUnlock.count({ where: { studentId: s.c.id } })).toBe(0);
    // the assignment's own (past) dueDate applies → LATE, soloNote not shown, teacher notified
    const list = await inj({ method: 'GET', url: `/api/assignments/student/courses/${s.course.id}`, headers: sh(s.c.id) });
    const item = list.json().data.find((x: any) => x.id === s.assignment.id);
    expect(item).toMatchObject({ isOverdue: true, soloNote: null, selfPaced: false });
    const res = await submit(s.course.id, s.assignment.id, s.c.id, { text: 'работа' });
    expect(res.json().data.status).toBe('LATE');
    expect(await app.prisma.notification.count({ where: { userId: s.teacher.id, userType: 'teacher' } })).toBe(1);
    // the AI grader never touches a teacher-led submission
    expect(await gradeSubmission(app.prisma, res.json().data.id)).toBe('skipped');
    expect(aiCreate).not.toHaveBeenCalled();
  });
});

describe('isolation from the course teacher', () => {
  it('review queue, progress, submissions, students, attendance, grading: teacher does not see self-paced students; admin does', async () => {
    const s = await seed();
    await passQuiz(s.course.id, s.quiz11.id, s.a.id);
    const subA = (await submit(s.course.id, s.assignment.id, s.a.id, { text: 'работа A' })).json().data;
    const subC = (await submit(s.course.id, s.assignment.id, s.c.id, { text: 'работа C' })).json().data;
    // the teacher got a notification only for C
    expect(await app.prisma.notification.count({ where: { userId: s.teacher.id } })).toBe(1);

    const queue = async (h: Record<string, string>) =>
      (await inj({ method: 'GET', url: '/api/teacher/review-queue', headers: h })).json().data.items.map((x: any) => x.submissionId);
    expect(await queue(s.th)).toEqual([subC.id]);
    expect((await queue(s.ah)).sort()).toEqual([subA.id, subC.id].sort());

    const progress = async (h: Record<string, string>) =>
      (await inj({ method: 'GET', url: `/api/teacher/courses/${s.course.id}/progress?period=30d`, headers: h })).json().data;
    const tp = await progress(s.th);
    expect(tp.students.map((x: any) => x.student.id)).toEqual([s.c.id]);
    expect(tp.groups.map((g: any) => g.id)).toEqual([s.led.id]);
    expect((await progress(s.ah)).students.map((x: any) => x.student.id).sort()).toEqual([s.a.id, s.b.id, s.c.id].sort());
    const detail = await inj({ method: 'GET', url: `/api/teacher/courses/${s.course.id}/progress/${s.a.id}`, headers: s.th });
    expect(detail.statusCode).toBe(404);

    const subs = await inj({ method: 'GET', url: `/api/assignments/courses/${s.course.id}/${s.assignment.id}`, headers: s.th });
    expect(subs.json().data.submissions.map((x: any) => x.studentId)).toEqual([s.c.id]);
    const list = await inj({ method: 'GET', url: `/api/assignments/courses/${s.course.id}`, headers: s.th });
    expect(list.json().data.find((x: any) => x.id === s.assignment.id).stats.submitted).toBe(1);

    const course = await inj({ method: 'GET', url: `/api/teacher/courses/${s.course.id}`, headers: s.th });
    expect(course.json().data.students.map((x: any) => x.student.id)).toEqual([s.c.id]);
    const students = await inj({ method: 'GET', url: `/api/teacher/courses/${s.course.id}/students`, headers: s.th });
    expect(students.json().data.map((x: any) => x.studentId)).toEqual([s.c.id]);
    const all = await inj({ method: 'GET', url: '/api/teacher/students?limit=50', headers: s.th });
    expect(all.json().data.map((x: any) => x.id)).toEqual([s.c.id]);
    const one = await inj({ method: 'GET', url: `/api/teacher/courses/${s.course.id}/students/${s.a.id}`, headers: s.th });
    expect(one.statusCode).toBe(404);
    const att = await inj({
      method: 'POST', url: `/api/teacher/courses/${s.course.id}/attendance`, headers: s.th,
      payload: { date: '2026-12-01', records: [{ studentId: s.a.id, status: 'PRESENT' }] },
    });
    expect(att.statusCode).toBe(400);
    const grade = await inj({ method: 'PUT', url: `/api/assignments/submissions/${subA.id}/grade`, headers: s.th, payload: { grade: 90 } });
    expect(grade.statusCode).toBe(404);
    const quizStats = await inj({ method: 'GET', url: `/api/quizzes/courses/${s.course.id}/${s.quiz11.id}/stats`, headers: s.th });
    expect(quizStats.json().data.students.map((x: any) => x.student.id)).toEqual([s.c.id]);

    // the self-paced group is listed for the teacher read-only, without students
    const groups = await inj({ method: 'GET', url: `/api/teacher/courses/${s.course.id}/lesson-groups`, headers: s.th });
    expect(groups.json().data.find((g: any) => g.id === s.sp.id)).toMatchObject({ selfPaced: true, studentCount: null });
    const spStudents = await inj({ method: 'GET', url: `/api/teacher/courses/${s.course.id}/lesson-groups/${s.sp.id}/students`, headers: s.th });
    expect(spStudents.statusCode).toBe(403);
    const spOpen = await inj({ method: 'POST', url: `/api/teacher/courses/${s.course.id}/lesson-groups/${s.sp.id}/open`, headers: s.th, payload: { next: true } });
    expect(spOpen.statusCode).toBe(403);
    const adminStudents = await inj({ method: 'GET', url: `/api/teacher/courses/${s.course.id}/lesson-groups/${s.sp.id}/students`, headers: s.ah });
    expect(adminStudents.json().data).toHaveLength(2);
  });

  it('admin creates / updates a self-paced group', async () => {
    const s = await seed();
    const res = await inj({ method: 'POST', url: `/api/admin/groups/courses/${s.course.id}`, headers: s.ah, payload: { name: 'Solo 2', selfPaced: true } });
    expect(res.statusCode).toBe(201);
    expect(res.json().data.selfPaced).toBe(true);
    const upd = await inj({ method: 'PUT', url: `/api/admin/groups/${res.json().data.id}`, headers: s.ah, payload: { selfPaced: false } });
    expect(upd.json().data.selfPaced).toBe(false);
    const bad = await inj({ method: 'PUT', url: `/api/admin/groups/${res.json().data.id}`, headers: s.ah, payload: { selfPaced: 'yes' } });
    expect(bad.statusCode).toBe(400);
  });
});

describe('AI grading', () => {
  const verdict = (score: number, needsRevision = false) => ({
    content: [{ type: 'text', text: JSON.stringify({
      score, feedback: 'Таблица полная, аргументы конкретные. Добавьте примеры из практики.', needsRevision,
      criteria: [{ name: 'Полнота', max: 50, given: Math.min(50, score), comment: 'ок' }, { name: 'Аргументация', max: 50, given: Math.max(0, score - 50), comment: 'ок' }],
    }) }],
    usage: { input_tokens: 1200, output_tokens: 300 },
  });
  const fakeFetch = (handler: (url: string) => { status: number; type: string; body: string }) =>
    vi.fn(async (url: string) => {
      const r = handler(String(url));
      return new Response(r.body, { status: r.status, headers: { 'content-type': r.type } });
    });

  async function submitted(text = 'см. документ', linkUrl = 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/edit') {
    const s = await seed();
    await passQuiz(s.course.id, s.quiz11.id, s.a.id);
    const res = await submit(s.course.id, s.assignment.id, s.a.id, { text, linkUrl });
    expect(res.statusCode).toBe(201);
    return { ...s, sub: res.json().data };
  }

  it('grades a public Google Doc: grade, «Проверено ИИ.», criteria meta, run logged, student notified, PII masked', async () => {
    const fetchMock = fakeFetch(() => ({ status: 200, type: 'text/plain; charset=utf-8', body: 'Мой скиллсет: внимательность… пишите на me@mail.ru' }));
    vi.stubGlobal('fetch', fetchMock);
    aiCreate.mockResolvedValueOnce(verdict(85));
    const s = await submitted();
    expect(await gradeSubmission(app.prisma, s.sub.id)).toBe('graded');
    expect(fetchMock.mock.calls[0][0]).toBe('https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/export?format=txt');
    const prompt = aiCreate.mock.calls[0][0];
    expect(prompt.model).toBe('claude-opus-5');
    expect(prompt.messages[0].content).toContain('Критерии оценки (100 баллов)');
    expect(prompt.messages[0].content).toContain('Сделайте работу за себя и за «коллегу».');
    expect(prompt.messages[0].content).toContain('[email]');
    expect(prompt.messages[0].content).not.toContain('me@mail.ru');
    const row = await app.prisma.assignmentSubmission.findUnique({ where: { id: s.sub.id } });
    expect(row).toMatchObject({ status: 'GRADED', grade: 85, gradedByAi: true, gradedByType: 'ai', aiState: 'DONE' });
    expect(row!.feedback!.startsWith('Проверено ИИ.')).toBe(true);
    expect(row!.aiGradeMeta).toMatchObject({ model: 'claude-opus-5', inputTokens: 1200, outputTokens: 300, score: 85 });
    expect(await app.prisma.aiGradingRun.count({ where: { submissionId: s.sub.id, ok: true } })).toBe(1);
    expect(await app.prisma.notification.count({ where: { userId: s.a.id, type: 'ASSIGNMENT_GRADED' } })).toBe(1);
    // idempotent: a second run does nothing
    expect(await gradeSubmission(app.prisma, s.sub.id)).toBe('skipped');
    expect(aiCreate).toHaveBeenCalledTimes(1);

    // admin override: a person's grade replaces the AI one
    const over = await inj({ method: 'PUT', url: `/api/assignments/submissions/${s.sub.id}/grade`, headers: s.ah, payload: { grade: 70, feedback: 'Исправлено админом' } });
    expect(over.statusCode).toBe(200);
    const after = await app.prisma.assignmentSubmission.findUnique({ where: { id: s.sub.id } });
    expect(after).toMatchObject({ grade: 70, gradedByAi: false, gradedByType: 'admin', gradedById: s.admin.id });
    expect(after!.aiGradeMeta).toMatchObject({ score: 85 }); // history kept
  });

  it('a private Google Doc is RETURNED asking to open link access, without an AI call', async () => {
    vi.stubGlobal('fetch', fakeFetch(() => ({ status: 200, type: 'text/html', body: '<html>Sign in – Google Accounts</html>' })));
    const s = await submitted();
    expect(await gradeSubmission(app.prisma, s.sub.id)).toBe('returned');
    const row = await app.prisma.assignmentSubmission.findUnique({ where: { id: s.sub.id } });
    expect(row).toMatchObject({ status: 'RETURNED', grade: null, gradedByAi: true, aiState: 'RETURNED' });
    expect(row!.feedback).toContain('Читатель для всех, у кого есть ссылка');
    expect(aiCreate).not.toHaveBeenCalled();
    // resubmitting resets the AI state for the new version
    const again = await submit(s.course.id, s.assignment.id, s.a.id, { text: 'x'.repeat(400), linkUrl: '' });
    expect(again.statusCode).toBe(201);
    const fresh = await app.prisma.assignmentSubmission.findUnique({ where: { id: s.sub.id } });
    expect(fresh).toMatchObject({ status: 'SUBMITTED', aiState: null, gradedByAi: false });
  });

  it('an unreadable link with a short text is RETURNED; a substantial text answer is graded on its own', async () => {
    vi.stubGlobal('fetch', fakeFetch(() => ({ status: 200, type: 'text/html', body: '<html><div id="root"></div></html>' })));
    const s = await submitted('ссылка', 'https://trello.com/b/abc/board');
    expect(await gradeSubmission(app.prisma, s.sub.id)).toBe('returned');
    expect((await app.prisma.assignmentSubmission.findUnique({ where: { id: s.sub.id } }))!.feedback).toContain('Вставьте ключевое содержимое');

    await submit(s.course.id, s.assignment.id, s.a.id, { text: 'Подробный ответ. '.repeat(30), linkUrl: 'https://trello.com/b/abc/board' });
    aiCreate.mockResolvedValueOnce(verdict(40, true));
    expect(await gradeSubmission(app.prisma, s.sub.id)).toBe('returned'); // score < 50 → returned for revision
    const row = await app.prisma.assignmentSubmission.findUnique({ where: { id: s.sub.id } });
    expect(row).toMatchObject({ status: 'RETURNED', grade: null, aiState: 'RETURNED' });
    expect(aiCreate.mock.calls[0][0].messages[0].content).toContain('could not be read');
  });

  it('invalid JSON twice → FAILED, the submission stays SUBMITTED for an admin', async () => {
    vi.stubGlobal('fetch', fakeFetch(() => ({ status: 200, type: 'text/plain', body: 'работа '.repeat(50) })));
    aiCreate.mockResolvedValue({ content: [{ type: 'text', text: 'Оценка: 90' }], usage: { input_tokens: 10, output_tokens: 5 } });
    const s = await submitted();
    expect(await gradeSubmission(app.prisma, s.sub.id)).toBe('failed');
    expect(aiCreate).toHaveBeenCalledTimes(2);
    const row = await app.prisma.assignmentSubmission.findUnique({ where: { id: s.sub.id } });
    expect(row).toMatchObject({ status: 'SUBMITTED', aiState: 'FAILED', gradedByAi: false });
    expect(await app.prisma.aiGradingRun.count({ where: { submissionId: s.sub.id, ok: false } })).toBe(2);
    // admins see it in the review queue with its AI state
    const q = await inj({ method: 'GET', url: '/api/teacher/review-queue', headers: s.ah });
    expect(q.json().data.items.find((x: any) => x.submissionId === s.sub.id)).toMatchObject({ aiState: 'FAILED' });
  });

  it('daily cap per student: the submission waits (job picks it up later)', async () => {
    process.env.AI_GRADING_DAILY_LIMIT = '1';
    vi.stubGlobal('fetch', fakeFetch(() => ({ status: 200, type: 'text/plain', body: 'работа '.repeat(50) })));
    const s = await submitted();
    await app.prisma.aiGradingRun.create({ data: { submissionId: s.sub.id, studentId: s.a.id, model: 'm', ok: true } });
    expect(await gradeSubmission(app.prisma, s.sub.id)).toBe('limit');
    expect(await app.prisma.assignmentSubmission.findUnique({ where: { id: s.sub.id } })).toMatchObject({ status: 'SUBMITTED', aiState: null, aiAttempts: 0 });
    expect(aiCreate).not.toHaveBeenCalled();
    // next day (or a higher limit): the job grades it
    process.env.AI_GRADING_DAILY_LIMIT = '5';
    aiCreate.mockResolvedValueOnce(verdict(90));
    const job = await runAiGradingJob(app.prisma);
    expect(job).toMatchObject({ candidates: 1, graded: 1 });
  });

  it('a stale claim (process died) is taken again by the job', async () => {
    vi.stubGlobal('fetch', fakeFetch(() => ({ status: 200, type: 'text/plain', body: 'работа '.repeat(50) })));
    const s = await submitted();
    await app.prisma.assignmentSubmission.update({ where: { id: s.sub.id }, data: { aiState: 'PENDING', aiAttemptedAt: new Date(Date.now() - 3600_000), aiAttempts: 1 } });
    aiCreate.mockResolvedValueOnce(verdict(75));
    expect(await runAiGradingJob(app.prisma)).toMatchObject({ candidates: 1, graded: 1 });
    expect(await app.prisma.assignmentSubmission.findUnique({ where: { id: s.sub.id } })).toMatchObject({ status: 'GRADED', grade: 75, aiAttempts: 2 });
  });

  it('never fetches private network addresses', async () => {
    setHostResolver(async () => ['10.0.0.5']);
    const fetchMock = fakeFetch(() => ({ status: 200, type: 'text/plain', body: 'secret' }));
    vi.stubGlobal('fetch', fetchMock);
    const s = await submitted('коротко', 'http://intranet.example/doc');
    expect(await gradeSubmission(app.prisma, s.sub.id)).toBe('returned');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
