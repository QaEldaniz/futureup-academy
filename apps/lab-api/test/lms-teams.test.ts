import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { signBody } from '../src/lib/lms-auth.js';
import { TEST_ACCOUNTS } from '../src/seed/data.js';
import { json, makeApp, register, testPrisma } from './helpers';

// LMS → lab-api: team sandboxes, «Сбросить данные группы», test accounts list.

const SECRET = 'lms-shared-secret-for-tests-0123456789abcdef';
let app: FastifyInstance;

beforeAll(async () => {
  app = await makeApp({ lmsSharedSecret: SECRET, requestLogs: false });
});
afterAll(async () => {
  await app.close();
});

const nonce = () => randomBytes(12).toString('hex');
const now = () => Math.floor(Date.now() / 1000);
function signed(url: string, body: Record<string, unknown>) {
  const raw = JSON.stringify({ ts: now(), nonce: nonce(), ...body });
  return app.inject({ method: 'POST', url: `/api/lab${url}`, headers: { 'content-type': 'application/json', 'x-lab-signature': signBody(SECRET, raw) }, payload: raw });
}
const id = (p: string) => `${p}_${randomUUID().slice(0, 8)}`;
const handoff = (lmsUserId: string, groupId: string, extra: Record<string, unknown> = {}) =>
  signed('/tenants/lms', { lmsUserId, role: 'student', displayName: lmsUserId, courseId: 'course_qa', groupId, ...extra });

describe('team sandboxes', () => {
  it('teacher creates a team with its own release; members get a token for it, others get 403', async () => {
    const groupId = id('g');
    const [s1, s2, s3] = [id('s'), id('s'), id('s')];
    const created = await signed('/teams/create', { groupId, name: 'Команда 1 — v1.1', release: '1.1', memberIds: [s1, s2, s2] });
    expect(created.statusCode).toBe(201);
    const team = json(created).team;
    expect(team).toMatchObject({ name: 'Команда 1 — v1.1', release: '1.1', memberIds: [s1, s2].sort() });

    const t1 = await handoff(s1, groupId, { teamId: team.id });
    expect(t1.statusCode).toBe(200);
    const b1 = json(t1);
    expect(b1.tenant.id).toBe(team.id);
    expect(b1.tenant.kind).toBe('team');
    expect(b1.tenant.release).toBe('1.1');
    expect(b1.tenant.name).toBe('Команда: Команда 1 — v1.1');
    // both members land in the SAME sandbox (shared data)
    expect(json(await handoff(s2, groupId, { teamId: team.id })).tenant.id).toBe(team.id);
    // the token opens the seeded shop
    const products = await app.inject({ method: 'GET', url: '/api/lab/products?limit=1', headers: { 'x-lab-tenant': b1.tenantToken } });
    expect(products.statusCode).toBe(200);

    // not a member → 403; wrong group → 404; teacher of the group → ok
    const outsider = await handoff(s3, groupId, { teamId: team.id });
    expect(outsider.statusCode).toBe(403);
    expect(json(outsider).error.code).toBe('NOT_A_TEAM_MEMBER');
    expect((await handoff(s1, id('g'), { teamId: team.id })).statusCode).toBe(404);
    expect((await handoff(s1, groupId, { teamId: team.id, groupId: null })).statusCode).toBe(403);
    const teacher = await signed('/tenants/lms', { lmsUserId: id('t'), role: 'teacher', displayName: 'T', courseId: 'course_qa', groupId, teamId: team.id });
    expect(json(teacher).tenant.id).toBe(team.id);

    // the personal sandbox without teamId is still the student's own
    expect(json(await handoff(s1, groupId)).tenant.id).not.toBe(team.id);
  });

  it('group release does not move team sandboxes; team release is changed separately', async () => {
    const groupId = id('g');
    const s1 = id('s');
    const personal = json(await handoff(s1, groupId)).tenant;
    const team = json(await signed('/teams/create', { groupId, name: 'A', release: '1.0', memberIds: [s1] })).team;
    const moved = await signed('/groups/release', { groupId, release: '1.1' });
    expect(json(moved).tenantsMoved).toBe(1);
    const p = await testPrisma().tenant.findUniqueOrThrow({ where: { id: personal.id } });
    const t = await testPrisma().tenant.findUniqueOrThrow({ where: { id: team.id } });
    expect(p.release).toBe('1.1');
    expect(t.release).toBe('1.0');
    const upd = await signed('/teams/update', { groupId, teamId: team.id, release: '1.2', name: 'A2', memberIds: [] });
    expect(json(upd).team).toMatchObject({ release: '1.2', name: 'A2', memberIds: [] });
    expect((await handoff(s1, groupId, { teamId: team.id })).statusCode).toBe(403);
  });

  it('list / mine / duplicate name / delete', async () => {
    const groupId = id('g');
    const s1 = id('s');
    const a = json(await signed('/teams/create', { groupId, name: 'Alpha', release: '1.0', memberIds: [s1] })).team;
    await signed('/teams/create', { groupId, name: 'Beta', release: '1.1', memberIds: [] });
    const dup = await signed('/teams/create', { groupId, name: 'Alpha', release: '1.1' });
    expect(dup.statusCode).toBe(409);
    expect(json(dup).error.code).toBe('TEAM_EXISTS');
    const list = json(await signed('/teams/list', { groupId }));
    expect(list.teams.map((t: { name: string }) => t.name)).toEqual(['Alpha', 'Beta']);
    const mine = json(await signed('/teams/mine', { groupId, lmsUserId: s1 }));
    expect(mine.teams).toEqual([{ id: a.id, name: 'Alpha', release: '1.0', members: 1 }]);
    expect(json(await signed('/teams/mine', { groupId, lmsUserId: id('s') })).teams).toEqual([]);
    expect(json(await signed('/teams/delete', { groupId, teamId: a.id })).ok).toBe(true);
    expect(await testPrisma().tenant.findUnique({ where: { id: a.id } })).toBeNull();
    expect((await signed('/teams/delete', { groupId, teamId: a.id })).statusCode).toBe(404);
  });

  it('a student tenant cannot be managed as a team; requests must be signed', async () => {
    const groupId = id('g');
    const personal = json(await handoff(id('s'), groupId)).tenant;
    expect((await signed('/teams/delete', { groupId, teamId: personal.id })).statusCode).toBe(404);
    const unsigned = await app.inject({ method: 'POST', url: '/api/lab/teams/create', payload: { groupId, name: 'X', release: '1.0', ts: now(), nonce: nonce() } });
    expect(unsigned.statusCode).toBe(401);
  });
});

describe('«Сбросить данные группы» (POST /groups/reset)', () => {
  it('re-seeds every sandbox of the group (students and teams), not other groups', async () => {
    const groupId = id('g');
    const other = id('g');
    const s1 = json(await handoff(id('s'), groupId));
    const s2 = json(await handoff(id('s'), groupId));
    const foreign = json(await handoff(id('s'), other));
    const team = json(await signed('/teams/create', { groupId, name: 'T', release: '1.1' })).team;

    // a buyer registers in every sandbox
    for (const x of [s1, s2, foreign]) await register(app, { tenantId: x.tenant.id, tenantToken: x.tenantToken });
    const users = (tid: string) => testPrisma().user.count({ where: { tenantId: tid } });
    expect(await users(s1.tenant.id)).toBe(TEST_ACCOUNTS.length + 1);

    const res = await signed('/groups/reset', { groupId });
    expect(res.statusCode).toBe(200);
    expect(json(res)).toMatchObject({ groupId, tenantsReset: 3, teamsReset: 1 });
    expect(await users(s1.tenant.id)).toBe(TEST_ACCOUNTS.length);
    expect(await users(s2.tenant.id)).toBe(TEST_ACCOUNTS.length);
    expect(await users(team.id)).toBe(TEST_ACCOUNTS.length);
    expect(await users(foreign.tenant.id)).toBe(TEST_ACCOUNTS.length + 1);

    expect(json(await signed('/groups/reset', { groupId, includeTeams: false })).tenantsReset).toBe(2);
    expect(json(await signed('/groups/reset', { groupId: id('empty') })).tenantsReset).toBe(0);
  });
});

describe('reports/match counts bugs of the student team sandboxes', () => {
  it('a 1.1-only bug is active for a student whose team is on 1.1 while the group is on 1.0', async () => {
    const groupId = id('g');
    const s1 = id('s');
    await handoff(s1, groupId);
    const report = {
      title: 'FIRST10 применяется у покупателя с доставленным заказом',
      steps: 'Войти как leyla@futuremart.az, положить Şəki paxlavası 21,00 ₼, ввести FIRST10',
      expected: 'MSG-24: промокод только для первого заказа',
      actual: 'Скидка 2,10 ₼ применена',
    };
    const before = json(await signed('/reports/match', { lmsUserId: s1, courseId: 'course_qa', groupId, report }));
    await signed('/teams/create', { groupId, name: 'R11', release: '1.1', memberIds: [s1] });
    const after = json(await signed('/reports/match', { lmsUserId: s1, courseId: 'course_qa', groupId, report }));
    // the release reported stays the personal one; the bug becomes matchable only with the 1.1 team
    expect(after.release).toBe('1.0');
    if (app.bugs.catalog.bugs.some((b) => b.id === 'BUG-CART-07')) {
      expect(before.verdict).not.toBe('found');
      expect(after.verdict).toBe('found');
      expect(after.bugId).toBe('BUG-CART-07');
    }
  });
});

describe('GET /test-accounts', () => {
  it('lists the seeded accounts (public, same list as the seed)', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/lab/test-accounts' });
    expect(res.statusCode).toBe(200);
    const { accounts } = json(res);
    expect(accounts.map((a: { email: string }) => a.email)).toEqual(TEST_ACCOUNTS.map((a) => a.email));
    expect(accounts.find((a: { role: string }) => a.role === 'seller_admin')).toMatchObject({ email: 'texno@futuremart.az', password: 'Texno2026' });
    expect(accounts.find((a: { role: string }) => a.role === 'support')).toMatchObject({ email: 'support@futuremart.az', password: 'Support2026' });
    expect(accounts[0].note.ru).toBeTruthy();
    // and they really log in
    const t = json(await handoff(id('s'), id('g')));
    for (const a of accounts) {
      const login = await app.inject({ method: 'POST', url: '/api/lab/auth/login', headers: { 'x-lab-tenant': t.tenantToken }, payload: { email: a.email, password: a.password } });
      expect(login.statusCode, a.email).toBe(200);
    }
  });
});
