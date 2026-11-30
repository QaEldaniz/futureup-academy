import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { headers, json, loginAs, makeApp, testPrisma, type Session } from './helpers';
import { bugTenant, MODES, offPlan, type Mode } from './bug-harness';

/** M1 Account + M14 auth contract: BUG-ACC-01…09, BUG-API-01, BUG-API-05 (BUG-ACC-10 is a storefront bug — ui-features.test.ts). */
let app: FastifyInstance;
beforeAll(async () => {
  app = await makeApp();
});
afterAll(async () => {
  await app.close();
});

const RU = (s: Session, now?: string) => ({ ...headers(s, false, now ?? '2026-12-01T09:00:00+04:00'), 'accept-language': 'ru' });

let n = 0;
function form(over: Record<string, unknown> = {}) {
  n++;
  return {
    firstName: 'Aysel',
    lastName: 'Quliyeva',
    email: `acc${n}_${Date.now()}@mail.az`,
    phone: `+99455${String(2000000 + n * 37 + (Date.now() % 1000))}`,
    password: 'Parol2026',
    passwordConfirm: 'Parol2026',
    birthDate: '1995-05-12',
    acceptTerms: true,
    ...over,
  };
}

async function register(s: Session, body: Record<string, unknown>, now?: string) {
  return app.inject({ method: 'POST', url: '/api/lab/auth/register', headers: RU(s, now), payload: body });
}

const created = (code: number) => code === 201 || code === 200;

describe('M1 registration bugs', () => {
  for (const mode of MODES) {
    it(`BUG-ACC-01 [${mode}] first name «Rəşad» (ə)`, async () => {
      const s = await bugTenant(app, 'BUG-ACC-01', mode);
      const res = await register(s, form({ firstName: 'Rəşad', lastName: 'Quliyev', email: 'rashad.q1@mail.az', phone: '+994 50 111 22 33', birthDate: '1995-05-12' }));
      // ö ü ğ ş ç are accepted in both modes
      const other = await register(s, form({ firstName: 'Gündüz', lastName: 'Öğüşçü' }));
      expect(created(other.statusCode)).toBe(true);
      if (mode === 'on') {
        expect(res.statusCode).toBe(422);
        expect(json(res).error.fields.firstName).toBe('Используйте от 2 до 50 букв; допустимы пробел, дефис и апостроф');
      } else expect(created(res.statusCode)).toBe(true);
    });

    it(`BUG-ACC-02 [${mode}] empty last name (1.1 regression)`, async () => {
      const s = await bugTenant(app, 'BUG-ACC-02', mode);
      const res = await register(s, form({ firstName: 'Aysel', lastName: '', email: 'aysel.t2@mail.az', phone: '+994 55 222 33 44', birthDate: '2000-03-01' }));
      if (mode === 'on') {
        expect(created(res.statusCode)).toBe(true);
        const row = await testPrisma().user.findFirst({ where: { tenantId: s.tenantId, email: 'aysel.t2@mail.az' } });
        expect(row?.lastName).toBe('');
      } else {
        expect(res.statusCode).toBe(422);
        expect(json(res).error.fields.lastName).toBe('Поле обязательно для заполнения');
      }
    });

    it(`BUG-ACC-03 [${mode}] phone «+994 50 123 45 67» with spaces`, async () => {
      const s = await bugTenant(app, 'BUG-ACC-03', mode);
      const res = await register(s, form({ email: 'tel.test3@mail.az', phone: '+994 50 123 45 67' }));
      if (mode === 'on') {
        expect(res.statusCode).toBe(422);
        expect(json(res).error.fields.phone).toBe('Введите номер в формате +994 XX XXX XX XX');
        expect(created((await register(s, form({ phone: '+994501234567' }))).statusCode)).toBe(true);
        expect(created((await register(s, form({ phone: '0501234568' }))).statusCode)).toBe(true);
      } else {
        expect(created(res.statusCode)).toBe(true);
        expect(json(res).user.phone).toBe('+994501234567');
      }
    });

    it(`BUG-ACC-04 [${mode}] password of 64 characters`, async () => {
      const s = await bugTenant(app, 'BUG-ACC-04', mode);
      const p64 = `${'a'.repeat(63)}1`;
      const res = await register(s, form({ email: 'len64@mail.az', phone: '+994 70 555 66 77', password: p64, passwordConfirm: p64 }));
      const p63 = `${'a'.repeat(62)}1`;
      expect(created((await register(s, form({ password: p63, passwordConfirm: p63 }))).statusCode)).toBe(true);
      const p65 = `${'a'.repeat(64)}1`;
      expect((await register(s, form({ password: p65, passwordConfirm: p65 }))).statusCode).toBe(422);
      if (mode === 'on') {
        expect(res.statusCode).toBe(422);
        expect(json(res).error.fields.password).toBe('Пароль должен содержать от 8 до 64 символов, минимум одну букву и одну цифру');
      } else expect(created(res.statusCode)).toBe(true);
    });

    it(`BUG-ACC-05 [${mode}] password without digits «qwertyui» (fixed in 1.2)`, async () => {
      const s = await bugTenant(app, 'BUG-ACC-05', mode);
      const res = await register(s, form({ email: 'nodigit5@mail.az', phone: '+994 51 444 55 66', password: 'qwertyui', passwordConfirm: 'qwertyui' }));
      const digits = await register(s, form({ password: '12345678', passwordConfirm: '12345678' }));
      if (mode === 'on') {
        expect(created(res.statusCode)).toBe(true);
        expect(created(digits.statusCode)).toBe(true);
      } else {
        expect(res.statusCode).toBe(422);
        expect(json(res).error.fields.password).toMatch(/^Пароль должен содержать/);
        expect(digits.statusCode).toBe(422);
      }
    });

    it(`BUG-ACC-06 [${mode}] 16th birthday today (fixed in 1.2)`, async () => {
      const s = await bugTenant(app, 'BUG-ACC-06', mode);
      const now = '2026-11-30T12:00:00+04:00';
      const res = await register(s, form({ email: 'age16@mail.az', phone: '+994 99 123 00 16', birthDate: '2010-11-30' }), now);
      expect(created((await register(s, form({ birthDate: '2010-11-29' }), now)).statusCode)).toBe(true);
      expect((await register(s, form({ birthDate: '2010-12-01' }), now)).statusCode).toBe(422); // still 15 — correct in both
      if (mode === 'on') {
        expect(res.statusCode).toBe(422);
        expect(json(res).error.fields.birthDate).toBe('Регистрация доступна с 16 лет');
      } else expect(created(res.statusCode)).toBe(true);
    });

    it(`BUG-ACC-07 [${mode}] password and confirmation differ`, async () => {
      const s = await bugTenant(app, 'BUG-ACC-07', mode);
      const res = await register(s, form({ email: 'mismatch7@mail.az', phone: '+994 77 700 70 07', password: 'Parol123', passwordConfirm: 'Parol124' }));
      if (mode === 'on') {
        expect(created(res.statusCode)).toBe(true);
        const login = (password: string) =>
          app.inject({ method: 'POST', url: '/api/lab/auth/login', headers: RU(s), payload: { email: 'mismatch7@mail.az', password } });
        const wrong = await login('Parol124');
        expect(wrong.statusCode).toBe(401);
        expect(json(wrong).error.message).toBe('Неверный логин или пароль');
        expect((await login('Parol123')).statusCode).toBe(200);
      } else {
        expect(res.statusCode).toBe(422);
        expect(json(res).error.fields.passwordConfirm).toBe('Пароли не совпадают');
      }
    });

    it(`BUG-ACC-08 [${mode}] the same e-mail in another letter case`, async () => {
      const s = await bugTenant(app, 'BUG-ACC-08', mode);
      expect(created((await register(s, form({ email: 'aysel.m@mail.az', phone: '+994 50 800 80 08' }))).statusCode)).toBe(true);
      const res = await register(s, form({ email: 'Aysel.M@mail.az', phone: '+994 50 800 80 09' }));
      const rows = await testPrisma().$queryRaw<Array<{ n: bigint }>>`
        SELECT count(*) AS n FROM users WHERE "tenantId" = ${s.tenantId} AND lower(email) = 'aysel.m@mail.az'`;
      if (mode === 'on') {
        expect(created(res.statusCode)).toBe(true);
        expect(Number(rows[0].n)).toBe(2);
      } else {
        expect(res.statusCode).toBe(409);
        expect(json(res).error.message).toBe('Этот email уже зарегистрирован');
        expect(Number(rows[0].n)).toBe(1);
      }
    });

    it(`BUG-ACC-09 [${mode}] 16th birthday at 00:30 Baku = still yesterday in UTC (1.2)`, async () => {
      const s = await bugTenant(app, 'BUG-ACC-09', mode);
      const body = { firstName: 'Nərmin', lastName: 'Əhmədova', email: 'nermin16@mail.az', phone: '+994502001616', password: 'Parol2026', birthDate: '2010-12-01', acceptTerms: true };
      const night = await register(s, body, '2026-12-01T00:30:00+04:00');
      const morning = await register(s, { ...body, email: 'nermin16b@mail.az', phone: '+994502001617' }, '2026-12-01T04:30:00+04:00');
      expect(created(morning.statusCode)).toBe(true);
      if (mode === 'on') {
        expect(night.statusCode).toBe(422);
        expect(json(night).error.fields.birthDate).toBe('Регистрация доступна с 16 лет');
      } else expect(created(night.statusCode)).toBe(true);
      // 23:59 on 30.11 Baku: really 15 — rejected in both modes
      expect((await register(s, { ...body, email: 'n3@mail.az', phone: '+994502001618' }, '2026-11-30T23:59:00+04:00')).statusCode).toBe(422);
    });
  }
});

describe('M14 auth contract bugs', () => {
  for (const mode of MODES) {
    it(`BUG-API-01 [${mode}] POST /auth/register status code`, async () => {
      const s = await bugTenant(app, 'BUG-API-01', mode);
      const res = await register(s, { firstName: 'Kamran', lastName: 'Rzayev', email: 'kamran.api1@mail.az', phone: '+994551112201', password: 'Parol2026', birthDate: '1998-04-15', acceptTerms: true });
      expect(res.statusCode).toBe(mode === 'on' ? 200 : 201);
      expect(json(res).user).toMatchObject({ email: 'kamran.api1@mail.az' });
      expect(res.body).not.toContain('passwordHash');
    });

    it(`BUG-API-05 [${mode}] GET /me leaks passwordHash`, async () => {
      const s = await loginAs(app, await bugTenant(app, 'BUG-API-05', mode), 'aysel');
      const res = await app.inject({ method: 'GET', url: '/api/lab/me', headers: headers(s) });
      expect(res.statusCode).toBe(200);
      if (mode === 'on') {
        expect(json(res).passwordHash).toMatch(/^\$2[aby]\$10\$/);
        expect(json(res)).toHaveProperty('failedLoginCount');
      } else {
        expect(res.body).not.toContain('passwordHash');
        expect(json(res)).toMatchObject({ email: 'aysel@futuremart.az', firstName: 'Aysel', lastName: 'Məmmədova' });
      }
    });
  }

  it('off-plans are what the catalog promises', () => {
    const plan = (id: string) => offPlan(app, id).how;
    expect(plan('BUG-ACC-05')).toBe('fixed in 1.2');
    expect(plan('BUG-ACC-01')).toBe('prod filter');
    expect(plan('BUG-ACC-09')).toBe('before it was introduced');
    expect(plan('BUG-API-01')).toMatch(/^teacher override/);
  });
});

export type { Mode };
