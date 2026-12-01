import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'dotenv';

/**
 * URL of the lab test database.
 * - LAB_TEST_DATABASE_URL when set (CI);
 * - otherwise LAB_DATABASE_URL (env or apps/lab-api/.env) with the database name replaced by `futuremart_test`;
 * - otherwise postgresql://localhost:5432/futuremart_test (local Homebrew Postgres, current OS user).
 * Guard rails: the database name must end with `_test` and the host must be local.
 */
export function testDatabaseUrl(): string {
  let url = process.env.LAB_TEST_DATABASE_URL;
  if (!url) {
    let base = process.env.LAB_DATABASE_URL;
    if (!base) {
      const envFile = path.resolve(__dirname, '../.env');
      if (fs.existsSync(envFile)) base = parse(fs.readFileSync(envFile)).LAB_DATABASE_URL;
    }
    const u = new URL(base || 'postgresql://localhost:5432/futuremart?schema=public');
    u.pathname = '/futuremart_test';
    url = u.toString();
  }
  const u = new URL(url);
  const db = u.pathname.replace(/^\//, '');
  if (!db.endsWith('_test')) throw new Error(`Refusing to run tests against database "${db}" (name must end with _test)`);
  if (!['localhost', '127.0.0.1', '::1', '[::1]', 'postgres'].includes(u.hostname)) {
    throw new Error(`Refusing to run tests against non-local host "${u.hostname}"`);
  }
  return url;
}

/** Local test copy of the read-only console role (local only, not a secret). */
export const SQL_TEST_ROLE = { name: 'futuremart_sql', password: 'futuremart_sql_local_test' } as const;

/** Same test database, logged in as the read-only console role (created by global-setup). */
export function sqlTestDatabaseUrl(): string {
  const u = new URL(testDatabaseUrl());
  u.username = SQL_TEST_ROLE.name;
  u.password = SQL_TEST_ROLE.password;
  u.search = '';
  return u.toString();
}
