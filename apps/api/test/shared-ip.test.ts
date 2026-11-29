import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyRequest } from 'fastify';
import { App, buildTestApp, resetDb, createStudent, bearer, randomIp, SCHOOL_IP, PASSWORD, MOBILE } from './helpers';
import { loginAttempts } from '../src/routes/auth.routes.js';
import { perUserRateLimit } from '../src/utils/rate-limit.js';

// Review-1: a classroom behind one school NAT shares one IP — limits must be per student / account.

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); loginAttempts.reset(); });

const ping = (studentId: string) => app.inject({
  method: 'POST', url: '/api/student/activity/ping', headers: bearer(app, studentId, 'student'),
  payload: { activeSeconds: 30, section: 'lesson' }, remoteAddress: SCHOOL_IP,
});

describe('activity ping: per student', () => {
  it('25 students from one IP all ping 3 times → no 429', async () => {
    const ids = [];
    for (let i = 0; i < 25; i++) ids.push((await createStudent(app.prisma)).id);
    for (let round = 0; round < 3; round++) {
      for (const id of ids) expect((await ping(id)).statusCode).toBe(200);
    }
  });

  it('one student over 20/min → 429 for that student only', async () => {
    const a = await createStudent(app.prisma);
    const b = await createStudent(app.prisma);
    for (let i = 0; i < 20; i++) expect((await ping(a.id)).statusCode).toBe(200);
    expect((await ping(a.id)).statusCode).toBe(429);
    expect((await ping(b.id)).statusCode).toBe(200);
  });
});

describe('login', () => {
  const login = (email: string, ip = SCHOOL_IP, password = PASSWORD) =>
    app.inject({ method: 'POST', url: '/api/auth/unified-login', headers: MOBILE, payload: { email, password }, remoteAddress: ip });

  it('a class of 40 logs in from one IP', async () => {
    const students = [];
    for (let i = 0; i < 40; i++) students.push(await createStudent(app.prisma));
    for (const s of students) expect((await login(s.email)).statusCode).toBe(200);
  });

  it('per account: the 11th attempt in a minute → 429 TOO_MANY_LOGIN_ATTEMPTS, even from other IPs', async () => {
    const st = await createStudent(app.prisma);
    const other = await createStudent(app.prisma);
    for (let i = 0; i < 10; i++) expect((await login(st.email, randomIp())).statusCode).toBe(200);
    const res = await login(st.email, randomIp());
    expect(res.statusCode).toBe(429);
    expect(res.json().code).toBe('TOO_MANY_LOGIN_ATTEMPTS');
    expect((await login(other.email)).statusCode).toBe(200);
  });

  it('e-mail case / spaces do not bypass the account limit', async () => {
    const st = await createStudent(app.prisma);
    for (let i = 0; i < 10; i++) await login(i % 2 ? st.email.toUpperCase() : ` ${st.email} `, randomIp());
    expect((await login(st.email, randomIp())).statusCode).toBe(429);
  });
});

describe('perUserRateLimit key', () => {
  it('Authorization header first, then the cookie, then the IP', () => {
    const { keyGenerator } = perUserRateLimit(app, 'x', 1);
    const a = app.jwt.sign({ id: 'A', role: 'student', type: 'student' });
    const b = app.jwt.sign({ id: 'B', role: 'student', type: 'student' });
    const req = (headers: Record<string, string>, cookies: Record<string, string> = {}) =>
      ({ headers, cookies, ip: '1.2.3.4' }) as unknown as FastifyRequest;
    expect(keyGenerator(req({ authorization: `Bearer ${a}` }, { futureup_token: b }))).toBe('x:student:A');
    expect(keyGenerator(req({ authorization: 'Bearer null' }, { futureup_token: b }))).toBe('x:student:B');
    expect(keyGenerator(req({}, { futureup_token: b }))).toBe('x:student:B');
    expect(keyGenerator(req({ authorization: 'Bearer a.b.c' }))).toBe('x:ip:1.2.3.4');
    expect(keyGenerator(req({}))).toBe('x:ip:1.2.3.4');
  });
});
