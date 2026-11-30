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
