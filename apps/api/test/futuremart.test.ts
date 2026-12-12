import { createHmac } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, bearer, buildTestApp, createCourse, createStudent, createTeacher, enroll, openLessonsForUngrouped, resetDb } from './helpers';
import { importFutureMartTasks, upsertGuideBlock } from '../src/utils/futuremart-import.js';
import { resetTestAccountsCache } from '../src/utils/futuremart.js';

// FutureMart ↔ LMS: SSO hand-off, task bank import + «Выдать группе», bug reports.
// lab-api is replaced by a small HTTP mock that verifies the HMAC exactly like lab-api does.

const SECRET = 'lms-shared-secret-for-tests-0123456789abcdef';
type Call = { path: string; body: any; headers: http.IncomingHttpHeaders };
const calls: Call[] = [];
type MockTeam = { id: string; groupId: string; name: string; release: string; memberIds: string[]; createdAt: string; resetAt: string | null };
const teams: MockTeam[] = [];
let labDown = false;
let matchVerdict: (body: any) => any = () => ({ verdict: 'found', bugId: 'BUG-CAT-07' });

const lab = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const send = (status: number, data: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    if (labDown) return send(500, { error: { code: 'INTERNAL_ERROR' } });
    const path = (req.url || '').replace(/^\/api\/lab/, '');
    if (req.method === 'GET' && path === '/test-accounts') {
      calls.push({ path, body: null, headers: req.headers });
      return send(200, { accounts: [
        { email: 'aysel@futuremart.az', password: 'Aysel2026', role: 'buyer', name: 'Aysel Məmmədova', note: { ru: 'Покупатель, заказов нет' } },
        { email: 'texno@futuremart.az', password: 'Texno2026', role: 'seller_admin', name: 'Texno Bazar', note: { ru: 'Продавец-админ' } },
      ] });
    }
    const body = raw ? JSON.parse(raw) : {};
    calls.push({ path, body, headers: req.headers });
    if (path === '/reset') {
      return ['tok-123', 'tok-team'].includes(String(req.headers['x-lab-tenant'])) ? send(200, { ok: true, ms: 42, products: 300 }) : send(401, { error: { code: 'UNAUTHORIZED' } });
    }
    const sig = `sha256=${createHmac('sha256', SECRET).update(raw).digest('hex')}`;
    if (req.headers['x-lab-signature'] !== sig) return send(401, { error: { code: 'BAD_SIGNATURE' } });
    if (Math.abs(Date.now() / 1000 - body.ts) > 120 || typeof body.nonce !== 'string') return send(401, { error: { code: 'STALE_REQUEST' } });
    if (path === '/tenants/lms') {
      if (body.teamId) {
        const team = teams.find((t) => t.id === body.teamId && t.groupId === body.groupId);
        if (!team) return send(404, { error: { code: 'TEAM_NOT_FOUND', message: 'Team sandbox not found in this group' } });
        if (body.role === 'student' && !team.memberIds.includes(body.lmsUserId)) return send(403, { error: { code: 'NOT_A_TEAM_MEMBER', message: 'Not a member of this team' } });
        return send(200, { tenant: { id: team.id, release: team.release, kind: 'team' }, tenantToken: 'tok-team', expiresIn: '12h', created: false, group: null, team: { id: team.id, name: team.name, release: team.release } });
      }
      return send(200, { tenant: { id: 'tenant-1', release: '1.0' }, tenantToken: 'tok-123', expiresIn: '12h', created: true, group: null });
    }
    if (path === '/groups/release') return send(200, { groupId: body.groupId, release: body.release, tenantsMoved: 3 });
    if (path === '/groups/reset') return send(200, { groupId: body.groupId, tenantsReset: 4, teamsReset: 1, ms: 321 });
    if (path === '/teams/list') return send(200, { groupId: body.groupId, teams: teams.filter((t) => t.groupId === body.groupId) });
    if (path === '/teams/create') {
      if (teams.some((t) => t.groupId === body.groupId && t.name === body.name)) return send(409, { error: { code: 'TEAM_EXISTS', message: 'A team with this name already exists in the group' } });
      const team = { id: `team-${teams.length + 1}`, groupId: body.groupId, name: body.name, release: body.release, memberIds: body.memberIds ?? [], createdAt: new Date().toISOString(), resetAt: null };
      teams.push(team);
      return send(201, { team });
    }
    if (path === '/teams/update') {
      const team = teams.find((t) => t.id === body.teamId && t.groupId === body.groupId);
      if (!team) return send(404, { error: { code: 'TEAM_NOT_FOUND', message: 'nf' } });
      Object.assign(team, { ...(body.name ? { name: body.name } : {}), ...(body.release ? { release: body.release } : {}), ...(body.memberIds ? { memberIds: body.memberIds } : {}) });
      return send(200, { team });
    }
    if (path === '/teams/delete') {
      const i = teams.findIndex((t) => t.id === body.teamId && t.groupId === body.groupId);
      if (i < 0) return send(404, { error: { code: 'TEAM_NOT_FOUND', message: 'nf' } });
      teams.splice(i, 1);
      return send(200, { ok: true, teamId: body.teamId });
    }
    if (path === '/teams/mine') {
      return send(200, { teams: teams.filter((t) => t.groupId === body.groupId && t.memberIds.includes(body.lmsUserId)).map((t) => ({ id: t.id, name: t.name, release: t.release, members: t.memberIds.length })) });
    }
    if (path === '/reports/match') {
      const m = matchVerdict(body);
      return send(200, {
        score: 0.8, reasons: [`Совпадение с ${m.bugId}`], candidates: [{ bugId: m.bugId, score: 0.8 }], release: '1.0', tenantId: 'tenant-1',
        quality: { score: 85, summary: 'Хороший отчёт', criteria: [{ id: 'title', label: 'Заголовок', score: 20, max: 20, feedback: [] }] },
        ...m,
      });
    }
    return send(404, { error: { code: 'ROUTE_NOT_FOUND' } });
  });
});

let app: App;
beforeAll(async () => {
  await new Promise<void>((r) => lab.listen(0, '127.0.0.1', () => r()));
  process.env.FUTUREMART_API_URL = `http://127.0.0.1:${(lab.address() as AddressInfo).port}`;
  process.env.LAB_LMS_SHARED_SECRET = SECRET;
  process.env.FUTUREMART_STAGE_URL = 'https://lab-stage.example.test';
  process.env.FUTUREMART_PROD_URL = 'https://lab.example.test';
  app = await buildTestApp();
});
afterAll(async () => {
  await app.close();
  await new Promise((r) => lab.close(r));
});
beforeEach(async () => {
  await resetDb(app.prisma);
  calls.length = 0;
  teams.length = 0;
  resetTestAccountsCache();
  labDown = false;
  matchVerdict = () => ({ verdict: 'found', bugId: 'BUG-CAT-07' });
});

/** QA course with FutureMart enabled, a lesson carrying the import marker, an enrolled student in a group, a teacher. */
async function setup() {
  const teacher = await createTeacher(app.prisma);
  const { course, lessons } = await createCourse(app.prisma, { lessons: 2, teacherId: teacher.id });
  await app.prisma.siteSetting.create({ data: { key: 'futuremart.courses', value: JSON.stringify([course.slug]) } });
  await app.prisma.lesson.update({ where: { id: lessons[0].id }, data: { teacherGuide: '<!-- qa-import:1.9 -->\n# План урока\nТекст учителя' } });
  const student = await createStudent(app.prisma);
  await enroll(app.prisma, student.id, course.id);
  const group = await openLessonsForUngrouped(app.prisma, course.id, [lessons[0].id]);
  return { teacher, course, lessons, student, group };
}

const post = (url: string, headers: Record<string, string>, payload: unknown = {}) => app.inject({ method: 'POST', url, headers, payload: payload as any });

describe('POST /api/futuremart/session', () => {
  it('enrolled student gets a stand URL with a tenant token; the signed call carries role + group; no secret leaks', async () => {
    const { course, student, group } = await setup();
    const res = await post('/api/futuremart/session', bearer(app, student.id, 'student'), { courseId: course.id, locale: 'ru' });
    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(d.url).toBe('https://lab-stage.example.test/ru?tenant=tok-123');
    expect(d.prodUrl).toBe('https://lab.example.test/ru?tenant=tok-123');
    expect(d.docsUrl).toBe('https://lab-stage.example.test/api/lab/docs');
    expect(res.body).not.toContain(SECRET);
    const call = calls.find((c) => c.path === '/tenants/lms')!;
    expect(call.body).toMatchObject({ lmsUserId: student.id, role: 'student', courseId: course.id, groupId: group.id });
    expect(call.body.release).toBeUndefined();
  });

  it('requires auth, enrollment and a FutureMart course', async () => {
    const { course, student, teacher } = await setup();
    expect((await post('/api/futuremart/session', {}, { courseId: course.id })).statusCode).toBe(401);
    const stranger = await createStudent(app.prisma);
    expect((await post('/api/futuremart/session', bearer(app, stranger.id, 'student'), { courseId: course.id })).statusCode).toBe(403);
    const { course: other } = await createCourse(app.prisma);
    await enroll(app.prisma, student.id, other.id);
    expect((await post('/api/futuremart/session', bearer(app, student.id, 'student'), { courseId: other.id })).statusCode).toBe(404);
    // teacher of the course: ok; another teacher: 403; parent: 403
    expect((await post('/api/futuremart/session', bearer(app, teacher.id, 'teacher'), { courseId: course.id })).statusCode).toBe(200);
    expect(calls.at(-1)!.body.role).toBe('teacher');
    const t2 = await createTeacher(app.prisma);
    expect((await post('/api/futuremart/session', bearer(app, t2.id, 'teacher'), { courseId: course.id })).statusCode).toBe(403);
    expect((await post('/api/futuremart/session', bearer(app, 'p1', 'parent'), { courseId: course.id })).statusCode).toBe(403);
  });

  it('a dropped enrollment cannot open the stand; the stand being down → 502', async () => {
    const { course, student } = await setup();
    labDown = true;
    expect((await post('/api/futuremart/session', bearer(app, student.id, 'student'), { courseId: course.id })).statusCode).toBe(502);
    await app.prisma.studentCourse.update({ where: { studentId_courseId: { studentId: student.id, courseId: course.id } }, data: { status: 'DROPPED' } });
    labDown = false;
    expect((await post('/api/futuremart/session', bearer(app, student.id, 'student'), { courseId: course.id })).statusCode).toBe(403);
  });

  it('reset: hand-off, then POST /reset with the tenant token', async () => {
    const { course, student } = await setup();
    const res = await post('/api/futuremart/reset', bearer(app, student.id, 'student'), { courseId: course.id });
    expect(res.statusCode).toBe(200);
    expect(calls.map((c) => c.path)).toEqual(['/tenants/lms', '/reset']);
  });
});

describe('task bank import + «Выдать группе»', () => {
  function blocksDir(tasks: unknown[], md: string) {
    const dir = mkdtempSync(join(tmpdir(), 'fm-blocks-'));
    writeFileSync(join(dir, '1.9.futuremart_tasks.json'), JSON.stringify(tasks));
    writeFileSync(join(dir, '1.9.md'), md);
    writeFileSync(join(dir, '1.99.futuremart_tasks.json'), '[]'); // no lesson with this code
    return dir;
  }
  const TASKS = [
    { level: 'green', title: 'На уроке', description: 'Открыть stage.lab.futureup.az', estimatedMinutes: 15, check: 'teacher' },
    { level: 'purple', title: 'Три бага каталога', description: 'Найти 3 бага', estimatedMinutes: 45, check: 'auto' },
  ];

  it('is idempotent; the guide block is replaced, the rest of the guide untouched', async () => {
    const { course, lessons } = await setup();
    const dir = blocksDir(TASKS, '## FutureMart: практика на стенде\nv1 stage.lab.futureup.az и lab.futureup.az');
    const hostMap: Array<[string, string]> = [['stage.lab.futureup.az', 'lab-stage.salesbot.az'], ['lab.futureup.az', 'lab.salesbot.az']];
    const s1 = await importFutureMartTasks(app.prisma, { dir, courseSlug: course.slug, hostMap });
    expect(s1).toMatchObject({ lessons: 1, created: 2, guidesUpdated: 1, missingLessons: ['1.99'] });
    const s2 = await importFutureMartTasks(app.prisma, { dir, courseSlug: course.slug, hostMap });
    expect(s2).toMatchObject({ created: 0, updated: 0, unchanged: 2, deleted: 0, guidesUpdated: 0 });
    expect(await app.prisma.lessonTaskTemplate.count({ where: { lessonId: lessons[0].id } })).toBe(2);
    const tpl = await app.prisma.lessonTaskTemplate.findFirstOrThrow({ where: { lessonId: lessons[0].id, level: 'green' } });
    expect(tpl.description).toBe('Открыть lab-stage.salesbot.az');

    // teacher edits the main part of the guide; the md changes → only the block is replaced
    const l0 = await app.prisma.lesson.findUniqueOrThrow({ where: { id: lessons[0].id } });
    expect(l0.teacherGuide).toContain('v1 lab-stage.salesbot.az и lab.salesbot.az');
    await app.prisma.lesson.update({ where: { id: l0.id }, data: { teacherGuide: l0.teacherGuide!.replace('Текст учителя', 'Текст учителя (правка)') } });
    writeFileSync(join(dir, '1.9.md'), '## FutureMart: практика на стенде\nv2');
    writeFileSync(join(dir, '1.9.futuremart_tasks.json'), JSON.stringify([TASKS[0]]));
    const s3 = await importFutureMartTasks(app.prisma, { dir, courseSlug: course.slug, hostMap });
    expect(s3).toMatchObject({ deleted: 1, guidesUpdated: 1 });
    const l1 = await app.prisma.lesson.findUniqueOrThrow({ where: { id: lessons[0].id } });
    expect(l1.teacherGuide).toContain('Текст учителя (правка)');
    expect(l1.teacherGuide).toContain('v2');
    expect(l1.teacherGuide).not.toContain('v1');
    expect(l1.teacherGuide!.match(/futuremart:start/g)).toHaveLength(1);
    expect(l1.teacherGuide!.startsWith('<!-- qa-import:1.9 -->')).toBe(true);
  });

  it('upsertGuideBlock appends once and replaces in place', () => {
    const g1 = upsertGuideBlock('Plan', 'A');
    expect(upsertGuideBlock(g1, 'A')).toBe(g1);
    expect(upsertGuideBlock(`${g1}\nafter`, 'B')).toBe('Plan\n\n<!-- futuremart:start -->\nB\n<!-- futuremart:end -->\n\nafter');
    expect(upsertGuideBlock(null, 'A')).toBe('<!-- futuremart:start -->\nA\n<!-- futuremart:end -->\n');
  });

  it('«Выдать группе» creates exactly one assignment; the student sees it in the lesson', async () => {
    const { course, lessons, teacher, student } = await setup();
    await importFutureMartTasks(app.prisma, { dir: blocksDir(TASKS, '## FM'), courseSlug: course.slug });
    const t = bearer(app, teacher.id, 'teacher');
    const list = await app.inject({ method: 'GET', url: `/api/futuremart/lessons/${lessons[0].id}/tasks`, headers: t });
    expect(list.statusCode).toBe(200);
    const purple = list.json().data.templates.find((x: any) => x.level === 'purple');
    expect(purple.issued).toBeNull();

    const url = `/api/futuremart/lessons/${lessons[0].id}/tasks/${purple.id}/issue`;
    const r1 = await post(url, t);
    expect(r1.statusCode).toBe(201);
    expect(r1.json().data.title).toBe('1.9 · Три бага каталога');
    const r2 = await post(url, t);
    expect(r2.statusCode).toBe(409);
    expect(r2.json().code).toBe('ALREADY_ISSUED');
    const rows = await app.prisma.assignment.findMany({ where: { courseId: course.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ lessonId: lessons[0].id, teacherId: teacher.id, maxScore: 100, description: 'Найти 3 бага', isOptional: true });

    const again = await app.inject({ method: 'GET', url: `/api/futuremart/lessons/${lessons[0].id}/tasks`, headers: t });
    expect(again.json().data.templates.find((x: any) => x.id === purple.id).issued.id).toBe(rows[0].id);

    const studentView = await app.inject({ method: 'GET', url: `/api/assignments/student/courses/${course.id}`, headers: bearer(app, student.id, 'student') });
    expect(JSON.stringify(studentView.json())).toContain('1.9 · Три бага каталога');

    // another teacher / a student cannot issue or list
    const t2 = await createTeacher(app.prisma);
    expect((await post(url, bearer(app, t2.id, 'teacher'))).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: `/api/futuremart/lessons/${lessons[0].id}/tasks`, headers: bearer(app, student.id, 'student') })).statusCode).toBe(403);
  });

  it('lesson block info: enabled only for a lesson with tasks of a FutureMart course, open for the student', async () => {
    const { course, lessons, student } = await setup();
    const h = bearer(app, student.id, 'student');
    expect((await app.inject({ method: 'GET', url: `/api/futuremart/lessons/${lessons[0].id}`, headers: h })).json().data.enabled).toBe(false);
    await importFutureMartTasks(app.prisma, { dir: blocksDir(TASKS, '## FM'), courseSlug: course.slug });
    const r = await app.inject({ method: 'GET', url: `/api/futuremart/lessons/${lessons[0].id}`, headers: h });
    expect(r.json().data).toMatchObject({ enabled: true, code: '1.9' });
    // closed lesson → 403
    expect((await app.inject({ method: 'GET', url: `/api/futuremart/lessons/${lessons[1].id}`, headers: h })).statusCode).toBe(403);
  });
});

describe('bug reports', () => {
  const REPORT = {
    title: 'Каталог: «Сначала дешёвые» сортирует цены как строки',
    steps: '1. Каталог\n2. Сортировка «Сначала дешёвые»',
    expected: '2,35 ₼ раньше 18,00 ₼',
    actual: '18,00 ₼ раньше 2,35 ₼',
    environment: 'stage, Chrome',
    severity: 'Major',
    priority: 'High',
  };

  it('found → stored with bugId; the student never sees the bug id; second report is a duplicate', async () => {
    const { course, lessons, student, teacher } = await setup();
    const h = bearer(app, student.id, 'student');
    const r1 = await post('/api/futuremart/reports', h, { ...REPORT, courseId: course.id, lessonId: lessons[0].id });
    expect(r1.statusCode).toBe(201);
    expect(r1.json().data).toMatchObject({ verdict: 'found', qualityScore: 85 });
    expect(r1.body).not.toContain('BUG-');
    expect(r1.body).not.toContain('Совпадение');
    const stored = await app.prisma.bugReport.findFirstOrThrow({ where: { studentId: student.id } });
    expect(stored).toMatchObject({ bugId: 'BUG-CAT-07', verdict: 'found', lessonId: lessons[0].id, tenant: 'tenant-1' });

    matchVerdict = (body) => (body.alreadyFoundIds.includes('BUG-CAT-07') ? { verdict: 'duplicate', bugId: 'BUG-CAT-07' } : { verdict: 'found', bugId: 'BUG-CAT-07' });
    const r2 = await post('/api/futuremart/reports', h, { ...REPORT, courseId: course.id });
    expect(r2.json().data.verdict).toBe('duplicate');
    expect(calls.filter((c) => c.path === '/reports/match').at(-1)!.body.alreadyFoundIds).toEqual(['BUG-CAT-07']);

    const my = await app.inject({ method: 'GET', url: `/api/futuremart/reports/my?courseId=${course.id}`, headers: h });
    expect(my.json().data).toHaveLength(2);
    expect(my.body).not.toContain('BUG-');

    // teacher: list with bug ids, counters, override, CSV
    const t = bearer(app, teacher.id, 'teacher');
    const list = await app.inject({ method: 'GET', url: `/api/futuremart/courses/${course.id}/reports`, headers: t });
    expect(list.statusCode).toBe(200);
    const data = list.json().data;
    expect(data.items).toHaveLength(2);
    expect(data.items[0].bugId).toBe('BUG-CAT-07');
    expect(data.students[0]).toMatchObject({ studentId: student.id, found: 1, duplicate: 1, notABug: 0 });
    const onlyDup = await app.inject({ method: 'GET', url: `/api/futuremart/courses/${course.id}/reports?verdict=duplicate`, headers: t });
    expect(onlyDup.json().data.items).toHaveLength(1);

    const dupId = onlyDup.json().data.items[0].id;
    const patch = await app.inject({ method: 'PATCH', url: `/api/futuremart/reports/${dupId}`, headers: t, payload: { teacherVerdict: 'not_a_bug', teacherNote: 'Это не баг' } });
    expect(patch.statusCode).toBe(200);
    expect(patch.json().data.verdict).toBe('not_a_bug');
    const after = await app.inject({ method: 'GET', url: `/api/futuremart/courses/${course.id}/reports`, headers: t });
    expect(after.json().data.students[0]).toMatchObject({ found: 1, duplicate: 0, notABug: 1 });
    expect((await app.inject({ method: 'PATCH', url: `/api/futuremart/reports/${dupId}`, headers: t, payload: { teacherVerdict: 'great' } })).statusCode).toBe(400);

    const csv = await app.inject({ method: 'GET', url: `/api/futuremart/courses/${course.id}/reports?format=csv`, headers: t });
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body.split('\r\n')[0]).toContain('createdAt,student,email');
    expect(csv.body).toContain('BUG-CAT-07');

    // students cannot read the teacher list or override
    expect((await app.inject({ method: 'GET', url: `/api/futuremart/courses/${course.id}/reports`, headers: h })).statusCode).toBe(403);
    expect((await app.inject({ method: 'PATCH', url: `/api/futuremart/reports/${dupId}`, headers: h, payload: { teacherVerdict: 'found' } })).statusCode).toBe(403);
    const t2 = await createTeacher(app.prisma);
    expect((await app.inject({ method: 'GET', url: `/api/futuremart/courses/${course.id}/reports`, headers: bearer(app, t2.id, 'teacher') })).statusCode).toBe(403);
  });

  it('validation, enrollment, stand down → stored as unknown for the teacher', async () => {
    const { course, student } = await setup();
    const h = bearer(app, student.id, 'student');
    expect((await post('/api/futuremart/reports', h, { courseId: course.id, title: 'x' })).statusCode).toBe(400);
    expect((await post('/api/futuremart/reports', h, { ...REPORT, courseId: course.id, attachments: 'javascript:alert(1)' })).statusCode).toBe(400);
    const stranger = await createStudent(app.prisma);
    expect((await post('/api/futuremart/reports', bearer(app, stranger.id, 'student'), { ...REPORT, courseId: course.id })).statusCode).toBe(403);
    labDown = true;
    const r = await post('/api/futuremart/reports', h, { ...REPORT, courseId: course.id });
    expect(r.statusCode).toBe(201);
    expect(r.json().data.verdict).toBe('unknown');
  });
});

describe('«Сбросить данные группы»', () => {
  it('teacher of the course resets every sandbox of the group with one signed call; others are refused', async () => {
    const { group, teacher, student } = await setup();
    const url = `/api/futuremart/groups/${group.id}/reset`;
    const r = await post(url, bearer(app, teacher.id, 'teacher'));
    expect(r.statusCode).toBe(200);
    expect(r.json().data).toMatchObject({ groupId: group.id, tenantsReset: 4, teamsReset: 1 });
    const call = calls.find((c) => c.path === '/groups/reset')!;
    expect(call.body).toMatchObject({ groupId: group.id, includeTeams: true });
    expect(call.headers['x-lab-signature']).toMatch(/^sha256=/);

    await post(url, bearer(app, teacher.id, 'teacher'), { includeTeams: false });
    expect(calls.filter((c) => c.path === '/groups/reset').at(-1)!.body.includeTeams).toBe(false);

    expect((await post(url, bearer(app, student.id, 'student'))).statusCode).toBe(403);
    const t2 = await createTeacher(app.prisma);
    expect((await post(url, bearer(app, t2.id, 'teacher'))).statusCode).toBe(403);
    // 3 calls per minute per teacher (2 above + the 404 one) → the 4th is rate-limited
    expect((await post('/api/futuremart/groups/nope/reset', bearer(app, teacher.id, 'teacher'))).statusCode).toBe(404);
    expect((await post(url, bearer(app, teacher.id, 'teacher'))).statusCode).toBe(429);
    // stand down → 502 (another teacher of the course, own rate-limit bucket)
    const co = await createTeacher(app.prisma);
    await app.prisma.teacherCourse.create({ data: { teacherId: co.id, courseId: group.courseId } });
    labDown = true;
    expect((await post(url, bearer(app, co.id, 'teacher'))).statusCode).toBe(502);
  });
});

describe('team sandboxes', () => {
  it('teacher creates / lists / edits / deletes; members must be students of the group', async () => {
    const { course, group, teacher, student } = await setup();
    const t = bearer(app, teacher.id, 'teacher');
    const base = `/api/futuremart/groups/${group.id}/teams`;
    const stranger = await createStudent(app.prisma);

    expect((await post(base, t, { name: 'Команда 1', release: '1.1', memberIds: [stranger.id] })).json().code).toBe('NOT_IN_GROUP');
    expect((await post(base, t, { name: '', release: '1.1' })).statusCode).toBe(400);
    expect((await post(base, t, { name: 'X', release: '9.9' })).statusCode).toBe(400);

    const created = await post(base, t, { name: 'Команда 1', release: '1.1', memberIds: [student.id] });
    expect(created.statusCode).toBe(201);
    const team = created.json().data;
    expect(calls.find((c) => c.path === '/teams/create')!.body).toMatchObject({ groupId: group.id, name: 'Команда 1', release: '1.1', memberIds: [student.id] });
    const dup = await post(base, t, { name: 'Команда 1', release: '1.0' });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().code).toBe('TEAM_EXISTS');

    const list = await app.inject({ method: 'GET', url: base, headers: t });
    expect(list.statusCode).toBe(200);
    const d = list.json().data;
    expect(d.students.map((s: any) => s.id)).toEqual([student.id]);
    expect(d.teams[0].members).toEqual([{ id: student.id, name: 'Test Student' }]);
    expect(d.releases).toEqual(['1.0', '1.1', '1.2']);

    const patch = await app.inject({ method: 'PATCH', url: `${base}/${team.id}`, headers: t, payload: { release: '1.0' } });
    expect(patch.statusCode).toBe(200);
    expect(patch.json().data.release).toBe('1.0');
    expect((await app.inject({ method: 'PATCH', url: `${base}/${team.id}`, headers: t, payload: {} })).statusCode).toBe(400);

    // students and foreign teachers cannot manage teams
    const h = bearer(app, student.id, 'student');
    expect((await app.inject({ method: 'GET', url: base, headers: h })).statusCode).toBe(403);
    expect((await post(base, h, { name: 'Y', release: '1.0' })).statusCode).toBe(403);
    const t2 = await createTeacher(app.prisma);
    expect((await app.inject({ method: 'GET', url: base, headers: bearer(app, t2.id, 'teacher') })).statusCode).toBe(403);

    const del = await app.inject({ method: 'DELETE', url: `${base}/${team.id}`, headers: t });
    expect(del.statusCode).toBe(200);
    expect((await app.inject({ method: 'DELETE', url: `${base}/${team.id}`, headers: t })).statusCode).toBe(404);
    expect(course.id).toBeTruthy();
  });

  it('student: «Моя песочница / Команда» — my teams, a token for the team sandbox, reset of the team sandbox', async () => {
    const { course, group, teacher, student } = await setup();
    await post(`/api/futuremart/groups/${group.id}/teams`, bearer(app, teacher.id, 'teacher'), { name: 'Команда 2', release: '1.1', memberIds: [student.id] });
    const h = bearer(app, student.id, 'student');
    const my = await app.inject({ method: 'GET', url: `/api/futuremart/teams/my?courseId=${course.id}`, headers: h });
    expect(my.statusCode).toBe(200);
    expect(my.json().data).toEqual([{ id: 'team-1', name: 'Команда 2', release: '1.1', members: 1 }]);
    expect(calls.find((c) => c.path === '/teams/mine')!.body).toMatchObject({ groupId: group.id, lmsUserId: student.id });

    const s = await post('/api/futuremart/session', h, { courseId: course.id, locale: 'ru', teamId: 'team-1' });
    expect(s.statusCode).toBe(200);
    expect(s.json().data).toMatchObject({ url: 'https://lab-stage.example.test/ru?tenant=tok-team', team: { id: 'team-1', name: 'Команда 2', release: '1.1' } });
    expect(calls.filter((c) => c.path === '/tenants/lms').at(-1)!.body).toMatchObject({ teamId: 'team-1', groupId: group.id, role: 'student' });

    // another student of the course (same group, not a member) → 403 with the lab code
    const other = await createStudent(app.prisma);
    await enroll(app.prisma, other.id, course.id);
    await app.prisma.studentCourse.update({ where: { studentId_courseId: { studentId: other.id, courseId: course.id } }, data: { groupId: group.id } });
    const denied = await post('/api/futuremart/session', bearer(app, other.id, 'student'), { courseId: course.id, teamId: 'team-1' });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().code).toBe('NOT_A_TEAM_MEMBER');
    expect((await post('/api/futuremart/session', h, { courseId: course.id, teamId: '../x' })).statusCode).toBe(400);

    const reset = await post('/api/futuremart/reset', h, { courseId: course.id, teamId: 'team-1' });
    expect(reset.statusCode).toBe(200);
    expect(calls.filter((c) => c.path === '/tenants/lms').at(-1)!.body.teamId).toBe('team-1');
    expect(calls.filter((c) => c.path === '/reset').at(-1)!.headers['x-lab-tenant']).toBe('tok-team');
  });
});

describe('test accounts of the stand', () => {
  it('student and teacher get the list from lab-api (cached); parents and anonymous do not', async () => {
    const { student, teacher } = await setup();
    const r = await app.inject({ method: 'GET', url: '/api/futuremart/test-accounts', headers: bearer(app, student.id, 'student') });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.map((a: any) => a.email)).toEqual(['aysel@futuremart.az', 'texno@futuremart.az']);
    await app.inject({ method: 'GET', url: '/api/futuremart/test-accounts', headers: bearer(app, teacher.id, 'teacher') });
    expect(calls.filter((c) => c.path === '/test-accounts')).toHaveLength(1);
    expect((await app.inject({ method: 'GET', url: '/api/futuremart/test-accounts' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/futuremart/test-accounts', headers: bearer(app, 'p1', 'parent') })).statusCode).toBe(403);
  });
});
