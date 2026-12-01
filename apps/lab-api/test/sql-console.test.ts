import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { validateSelect } from '../src/lib/sql-console.js';
import { sqlTestDatabaseUrl } from './db-url';
import { headers, json, makeApp, newTenant, register, testPrisma, type Session } from './helpers';

// Read-only SQL console: SELECT-only, current tenant only, timeout, row limit, misconfiguration guard.

let app: FastifyInstance;
let a: Session;
let b: Session;
let emailA: string;
let emailB: string;

beforeAll(async () => {
  app = await makeApp({ sqlDatabaseUrl: sqlTestDatabaseUrl(), sqlTimeoutMs: 1000, sqlRowLimit: 500 });
  a = await newTenant(app, { seed: 101 });
  b = await newTenant(app, { seed: 202 });
  emailA = `sql_a_${Date.now()}@mail.az`;
  emailB = `sql_b_${Date.now()}@mail.az`;
  a = await register(app, a, { email: emailA });
  b = await register(app, b, { email: emailB });
});
afterAll(async () => {
  await app.close();
});

const run = (s: Session, query: string) => app.inject({ method: 'POST', url: '/api/lab/sql', headers: headers(s, false, null), payload: { query } });

describe('SQL console: reads the current sandbox', () => {
  it('returns columns + rows of the own tenant only', async () => {
    const res = await run(a, 'SELECT email, role FROM users ORDER BY email');
    expect(res.statusCode).toBe(200);
    const body = json(res);
    expect(body.columns.map((c: { name: string }) => c.name)).toEqual(['email', 'role']);
    const emails = body.rows.map((r: unknown[]) => r[0]);
    expect(emails).toContain(emailA);
    expect(emails).toContain('aysel@futuremart.az');
    expect(emails).not.toContain(emailB);
    // 5 seeded accounts + the registered buyer
    expect(body.rowCount).toBe(6);
    expect(body.truncated).toBe(false);

    const other = json(await run(b, `SELECT count(*) AS n FROM users WHERE email = '${emailA}'`));
    expect(other.rows[0][0]).toBe(0);
  });

  it('typed values: numbers, booleans, money as exact strings; empty result still has columns', async () => {
    const r = json(await run(a, "SELECT sku, price, stock, reserved, is_active FROM products WHERE sku = 'FM-1006'"));
    expect(r.rows[0]).toEqual(['FM-1006', '64.99', 7, 0, true]);
    const empty = json(await run(a, "SELECT number, total FROM orders WHERE number = 'nope'"));
    expect(empty.rows).toEqual([]);
    expect(empty.columns.map((c: { name: string }) => c.name)).toEqual(['number', 'total']);
  });

  it('joins and CTEs work; the catalog SQL of the bug key runs as written', async () => {
    const r = await run(a, `WITH l AS (SELECT id FROM users WHERE email = 'leyla@futuremart.az')
      SELECT o.number, o.status, o.subtotal, o.discount, o.delivery_fee, o.total FROM orders o JOIN l ON l.id = o.user_id ORDER BY o.created_at DESC`);
    expect(r.statusCode).toBe(200);
    expect(json(r).rows.map((x: unknown[]) => x[1])).toEqual(['delivered', 'delivered']);
    const hist = await run(a, 'SELECT from_status, to_status, actor_role, created_at FROM order_status_history ORDER BY created_at LIMIT 3');
    expect(hist.statusCode).toBe(200);
  });

  it('row limit: at most 500 rows, truncated flag', async () => {
    const r = json(await run(a, 'SELECT p.sku, c.slug FROM products p CROSS JOIN categories c'));
    expect(r.rowCount).toBe(500);
    expect(r.truncated).toBe(true);
  });

  it('schema endpoint lists the views and their columns (no tenant ids, no password hashes)', async () => {
    const r = json(await app.inject({ method: 'GET', url: '/api/lab/sql/schema', headers: headers(a, false, null) }));
    expect(r.enabled).toBe(true);
    const tables = r.tables.map((t: { table: string }) => t.table);
    expect(tables).toEqual(expect.arrayContaining(['orders', 'order_items', 'payments', 'products', 'users', 'promo_codes', 'order_status_history']));
    const cols = r.tables.flatMap((t: { columns: Array<{ name: string }> }) => t.columns.map((c) => c.name));
    expect(cols).not.toContain('tenantId');
    expect(cols).not.toContain('passwordHash');
    expect(cols).not.toContain('password_hash');
  });
});

describe('SQL console: isolation', () => {
  it('forging app.tenant_id from inside the query shows nothing of the other tenant', async () => {
    // set_config is rejected by the validator …
    expect(json(await run(a, `SELECT set_config('app.tenant_id', '${b.tenantId}', true)`)).error.code).toBe('SQL_NOT_ALLOWED');
    // … and even on a raw connection of the console role the forged id (without the signature) sees no rows.
    const client = new pg.Client({ connectionString: sqlTestDatabaseUrl() });
    await client.connect();
    try {
      await client.query('BEGIN READ ONLY');
      await client.query(`SELECT set_config('app.tenant_id', $1, true), set_config('app.tenant_sig', 'forged', true)`, [b.tenantId]);
      const forged = await client.query('SELECT count(*)::int AS n FROM sql_lab.users');
      expect(forged.rows[0].n).toBe(0);
      await client.query('ROLLBACK');
      // No access to the real tables, the secret, or a role switch.
      for (const q of ['SELECT * FROM public.users LIMIT 1', 'SELECT * FROM sql_lab_private.secret', 'SELECT * FROM public.orders LIMIT 1']) {
        await expect(client.query(q)).rejects.toThrow(/permission denied/);
      }
      await expect(client.query("SET ROLE postgres")).rejects.toThrow();
      await expect(client.query("INSERT INTO sql_lab.users (id) VALUES ('x')")).rejects.toThrow();
    } finally {
      await client.end();
    }
  });

  it('the real tables are not reachable through the console', async () => {
    const r = await run(a, 'SELECT email FROM public.users');
    expect(r.statusCode).toBe(400);
    expect(json(r).error.code).toBe('SQL_PERMISSION_DENIED');
  });

  it('system catalogs are blocked', async () => {
    for (const q of ['SELECT * FROM pg_stat_activity', 'SELECT * FROM information_schema.tables', 'SELECT "pg_sleep"(1)', "SELECT * FROM U&\"pg_roles\""]) {
      const r = await run(a, q);
      expect(r.statusCode, q).toBe(400);
      expect(['SQL_NOT_ALLOWED'], q).toContain(json(r).error.code);
    }
  });
});

describe('SQL console: writes are rejected', () => {
  it.each([
    ["INSERT INTO users (id) VALUES ('x')", 'SQL_NOT_SELECT'],
    ["UPDATE orders SET total = 0", 'SQL_NOT_SELECT'],
    ['DELETE FROM orders', 'SQL_NOT_SELECT'],
    ['DROP VIEW orders', 'SQL_NOT_SELECT'],
    ['SELECT 1; DELETE FROM orders', 'SQL_MULTI_STATEMENT'],
    ['WITH d AS (DELETE FROM orders RETURNING *) SELECT * FROM d', 'SQL_NOT_ALLOWED'],
    ['SELECT * INTO copy_of_orders FROM orders', 'SQL_NOT_ALLOWED'],
    ['SELECT * FROM orders FOR UPDATE', 'SQL_NOT_ALLOWED'],
    ['SELECT $$x$$', 'SQL_NOT_ALLOWED'],
    ['', 'VALIDATION_ERROR'],
  ])('%s → %s', async (q, code) => {
    const r = await run(a, q);
    expect(r.statusCode).toBe(400);
    expect(json(r).error.code).toBe(code);
  });

  it('a string literal with ";" and keywords is just a string; trailing ";" and comments are fine', async () => {
    const r = await run(a, "-- comment\nSELECT 'x; DELETE FROM orders' AS s /* block */ ;");
    expect(r.statusCode).toBe(200);
    expect(json(r).rows).toEqual([['x; DELETE FROM orders']]);
  });

  it('data is unchanged after all of the above', async () => {
    const n = await testPrisma().order.count({ where: { tenantId: a.tenantId } });
    expect(n).toBe(2);
  });

  it('the database itself refuses writes even when the validator is bypassed', async () => {
    const client = new pg.Client({ connectionString: sqlTestDatabaseUrl() });
    await client.connect();
    try {
      await client.query('BEGIN READ ONLY');
      await expect(client.query('CREATE TABLE sql_lab.x (id int)')).rejects.toThrow(/read-only|permission denied/);
      await client.query('ROLLBACK');
    } finally {
      await client.end();
    }
  });
});

describe('SQL console: limits', () => {
  it('statement timeout cancels a long query', async () => {
    const started = Date.now();
    const r = await run(a, 'SELECT count(*) FROM generate_series(1, 100000000) g1');
    expect(r.statusCode).toBe(400);
    expect(json(r).error.code).toBe('SQL_TIMEOUT');
    expect(Date.now() - started).toBeLessThan(8000);
    // the pool is still usable
    expect((await run(a, 'SELECT 1 AS one')).statusCode).toBe(200);
  });

  it('syntax errors come back with the Postgres message', async () => {
    const r = await run(a, 'SELECT nope FROM orders');
    expect(r.statusCode).toBe(400);
    expect(json(r).error.code).toBe('SQL_ERROR');
    expect(json(r).error.message).toMatch(/nope/);
  });

  it('needs a sandbox token', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/lab/sql', payload: { query: 'SELECT 1' } });
    expect(r.statusCode).toBe(401);
  });

  it('refuses to run with an over-privileged connection (misconfiguration guard)', async () => {
    const { testDatabaseUrl } = await import('./db-url');
    const bad = await makeApp({ sqlDatabaseUrl: testDatabaseUrl() });
    try {
      const r = await bad.inject({ method: 'POST', url: '/api/lab/sql', headers: headers(a, false, null), payload: { query: 'SELECT 1' } });
      expect(r.statusCode).toBe(503);
      expect(json(r).error.code).toBe('SQL_MISCONFIGURED');
    } finally {
      await bad.close();
    }
  });

  it('without LAB_SQL_DATABASE_URL the console is disabled', async () => {
    const off = await makeApp({ sqlDatabaseUrl: null });
    try {
      const r = await off.inject({ method: 'POST', url: '/api/lab/sql', headers: headers(a, false, null), payload: { query: 'SELECT 1' } });
      expect(r.statusCode).toBe(503);
      expect(json(r).error.code).toBe('SQL_DISABLED');
      const s = json(await off.inject({ method: 'GET', url: '/api/lab/sql/schema', headers: headers(a, false, null) }));
      expect(s.enabled).toBe(false);
    } finally {
      await off.close();
    }
  });
});

describe('validateSelect (unit)', () => {
  it('keeps the statement, strips comments and the trailing semicolon', () => {
    expect(validateSelect('select 1 -- x\n;')).toBe('select 1');
    expect(validateSelect('WITH x AS (SELECT 1) SELECT * FROM x')).toBe('WITH x AS (SELECT 1) SELECT * FROM x');
    expect(validateSelect("SELECT E'it\\'s; ok'")).toBe("SELECT E'it\\'s; ok'");
    expect(validateSelect('SELECT comment, street FROM orders')).toBe('SELECT comment, street FROM orders');
  });
  it('rejects tricks', () => {
    expect(() => validateSelect('SELECT 1 /* unterminated')).toThrow();
    expect(() => validateSelect("SELECT 'unterminated")).toThrow();
    expect(() => validateSelect('SELECT "pg_catalog".now()')).toThrow();
    expect(() => validateSelect('SELECT 1;;')).toThrow();
    expect(() => validateSelect('/* only a comment */')).toThrow();
  });
});
