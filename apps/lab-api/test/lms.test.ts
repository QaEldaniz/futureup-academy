import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { signBody } from '../src/lib/lms-auth.js';
import { json, makeApp, testPrisma } from './helpers';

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

function signed(url: string, body: Record<string, unknown>, opts: { secret?: string; raw?: string } = {}) {
  const raw = opts.raw ?? JSON.stringify({ ts: now(), nonce: nonce(), ...body });
  return app.inject({
    method: 'POST',
    url,
    headers: { 'content-type': 'application/json', 'x-lab-signature': signBody(opts.secret ?? SECRET, raw) },
    payload: raw,
  });
}

const uid = () => `u_${randomUUID().slice(0, 8)}`;
const handoff = (extra: Record<string, unknown> = {}) =>
  signed('/api/lab/tenants/lms', { lmsUserId: uid(), role: 'student', displayName: 'Aysel', courseId: 'course_qa', groupId: `g_${uid()}`, ...extra });

describe('LMS HMAC authentication', () => {
  it('accepts a correctly signed hand-off and the token opens the sandbox', async () => {
    const res = await handoff();
    expect(res.statusCode).toBe(200);
    const b = json(res);
    expect(b.created).toBe(true);
    expect(b.tenant.kind).toBe('lms');
    const me = await app.inject({ method: 'GET', url: '/api/lab/tenant', headers: { 'x-lab-tenant': b.tenantToken } });
    expect(me.statusCode).toBe(200);
    expect(json(me).id).toBe(b.tenant.id);
    // the sandbox is seeded
    const products = await app.inject({ method: 'GET', url: '/api/lab/products?limit=1', headers: { 'x-lab-tenant': b.tenantToken } });
    expect(products.statusCode).toBe(200);
  });

  it('rejects a wrong secret', async () => {
    const res = await signed('/api/lab/tenants/lms', { lmsUserId: uid(), role: 'student', displayName: 'X', courseId: 'c1' }, { secret: 'x'.repeat(40) });
    expect(res.statusCode).toBe(401);
    expect(json(res).error.code).toBe('BAD_SIGNATURE');
  });

  it('rejects a missing signature', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/lab/tenants/lms',
      payload: { lmsUserId: uid(), role: 'student', displayName: 'X', courseId: 'c1', ts: now(), nonce: nonce() },
    });
    expect(res.statusCode).toBe(401);
    expect(json(res).error.code).toBe('BAD_SIGNATURE');
  });

  it('rejects a body changed after signing', async () => {
    const raw = JSON.stringify({ lmsUserId: uid(), role: 'student', displayName: 'X', courseId: 'c1', ts: now(), nonce: nonce() });
    const res = await app.inject({
      method: 'POST',
      url: '/api/lab/tenants/lms',
      headers: { 'content-type': 'application/json', 'x-lab-signature': signBody(SECRET, raw) },
      payload: raw.replace('"student"', '"teacher"'),
    });
    expect(res.statusCode).toBe(401);
  });

  it('rejects a stale timestamp (|now − ts| > 120 s)', async () => {
    const res = await signed('/api/lab/tenants/lms', { lmsUserId: uid(), role: 'student', displayName: 'X', courseId: 'c1', ts: now() - 121 });
    expect(res.statusCode).toBe(401);
    expect(json(res).error.code).toBe('STALE_REQUEST');
    const future = await signed('/api/lab/tenants/lms', { lmsUserId: uid(), role: 'student', displayName: 'X', courseId: 'c1', ts: now() + 300 });
    expect(json(future).error.code).toBe('STALE_REQUEST');
  });

  it('rejects a replayed nonce', async () => {
    const raw = JSON.stringify({ lmsUserId: uid(), role: 'student', displayName: 'X', courseId: 'c1', ts: now(), nonce: nonce() });
    const first = await signed('/api/lab/tenants/lms', {}, { raw });
    expect(first.statusCode).toBe(200);
    const replay = await signed('/api/lab/tenants/lms', {}, { raw });
    expect(replay.statusCode).toBe(401);
    expect(json(replay).error.code).toBe('REPLAYED_REQUEST');
  });

  it('answers 503 when the stand has no shared secret', async () => {
    const off = await makeApp({ lmsSharedSecret: null });
    try {
      const raw = JSON.stringify({ lmsUserId: uid(), role: 'student', displayName: 'X', courseId: 'c1', ts: now(), nonce: nonce() });
      const res = await off.inject({ method: 'POST', url: '/api/lab/tenants/lms', headers: { 'content-type': 'application/json', 'x-lab-signature': signBody(SECRET, raw) }, payload: raw });
      expect(res.statusCode).toBe(503);
    } finally {
      await off.close();
    }
  });

  it('is hidden from Swagger', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/lab/docs/json' });
    const paths = Object.keys(json(res).paths);
    expect(paths.some((p) => p.includes('/tenants/lms') || p.includes('/reports/match'))).toBe(false);
  });
});

describe('LMS tenant idempotency and group release', () => {
  it('returns the same tenant for the same (course, user), a different one for another course', async () => {
    const user = uid();
    const a = json(await handoff({ lmsUserId: user }));
    const b = json(await handoff({ lmsUserId: user, groupId: a.group.id }));
    expect(b.created).toBe(false);
    expect(b.tenant.id).toBe(a.tenant.id);
    const other = json(await handoff({ lmsUserId: user, courseId: 'another_course' }));
    expect(other.tenant.id).not.toBe(a.tenant.id);
    expect(await testPrisma().tenant.count({ where: { externalId: `lms:course_qa:${user}` } })).toBe(1);
  });

  it('tenants follow the group release; only a teacher can change it', async () => {
    const groupId = `g_${uid()}`;
    const s1 = json(await handoff({ groupId }));
    expect(s1.tenant.release).toBe('1.0');
    // a student cannot move the group
    const s2 = json(await handoff({ groupId, release: '1.2' }));
    expect(s2.tenant.release).toBe('1.0');
    // the teacher moves the group: existing tenants follow
    const t = json(await handoff({ groupId, role: 'teacher', release: '1.1' }));
    expect(t.tenant.release).toBe('1.1');
    const tenant1 = await testPrisma().tenant.findUniqueOrThrow({ where: { id: s1.tenant.id } });
    expect(tenant1.release).toBe('1.1');
    // new tenants of the group start on the group release
    const s3 = json(await handoff({ groupId }));
    expect(s3.tenant.release).toBe('1.1');
    // explicit group endpoint
    const r = await signed('/api/lab/groups/release', { groupId, release: '1.2' });
    expect(r.statusCode).toBe(200);
    expect(json(r).tenantsMoved).toBeGreaterThanOrEqual(3);
    expect((await testPrisma().tenant.findUniqueOrThrow({ where: { id: s3.tenant.id } })).release).toBe('1.2');
  });

  it('validates the body (unknown release, bad role)', async () => {
    expect((await handoff({ role: 'admin' })).statusCode).toBe(400);
    expect((await signed('/api/lab/groups/release', { groupId: 'g1', release: '9.9' })).statusCode).toBe(400);
  });
});

describe('LMS report matching', () => {
  const sortReport = {
    title: 'Каталог: сортировка «Сначала дешёвые» сортирует цены как строки — 18,00 ₼ выше 2,35 ₼',
    steps: '1. Открыть каталог\n2. Выбрать сортировку «Сначала дешёвые»\n3. Посмотреть порядок цен',
    expected: 'Товары упорядочены по возрастанию цены: 2,35 ₼ раньше 18,00 ₼ (CAT-8)',
    actual: 'Товар за 18,00 ₼ стоит выше товара за 2,35 ₼ — цены сравниваются как строки',
    environment: 'stage, Chrome 131, macOS',
    severity: 'Major',
    priority: 'High',
  };

  it('finds an active bug, then reports a duplicate when already credited; quality is computed', async () => {
    const user = uid();
    await handoff({ lmsUserId: user });
    const r1 = await signed('/api/lab/reports/match', { lmsUserId: user, courseId: 'course_qa', report: sortReport });
    expect(r1.statusCode).toBe(200);
    const m1 = json(r1);
    expect(m1.verdict).toBe('found');
    expect(m1.bugId).toBe('BUG-CAT-07');
    expect(m1.quality.score).toBeGreaterThan(50);
    const r2 = await signed('/api/lab/reports/match', { lmsUserId: user, courseId: 'course_qa', report: sortReport, alreadyFoundIds: ['BUG-CAT-07'] });
    expect(json(r2).verdict).toBe('duplicate');
  });

  it('works without a sandbox (release of the group, else 1.0) and rejects unsigned calls', async () => {
    const res = await signed('/api/lab/reports/match', { lmsUserId: uid(), courseId: 'course_qa', report: sortReport });
    expect(res.statusCode).toBe(200);
    expect(json(res).release).toBe('1.0');
    const unsigned = await app.inject({ method: 'POST', url: '/api/lab/reports/match', payload: { lmsUserId: 'x', courseId: 'c', report: sortReport, ts: now(), nonce: nonce() } });
    expect(unsigned.statusCode).toBe(401);
  });
});
