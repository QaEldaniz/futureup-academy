import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * URL of the test database.
 * - TEST_DATABASE_URL when set (CI);
 * - otherwise DATABASE_URL (env or apps/api/.env) with the database name replaced by `futureup_test`.
 * The database name must end with `_test` and the host must be local, so the tests can never
 * truncate a dev or production database.
 */
export function testDatabaseUrl(): string {
  let url = process.env.TEST_DATABASE_URL;
  if (!url) {
    let base = process.env.DATABASE_URL;
    if (!base) {
      const envFile = path.resolve(here, '../.env');
      if (fs.existsSync(envFile)) base = parse(fs.readFileSync(envFile)).DATABASE_URL;
    }
    if (!base) throw new Error('Set TEST_DATABASE_URL (or DATABASE_URL in apps/api/.env) to run the API tests');
    const u = new URL(base);
    u.pathname = '/futureup_test';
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
