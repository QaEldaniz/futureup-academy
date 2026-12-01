import { execSync } from 'node:child_process';
import path from 'node:path';
import { PrismaClient } from '../generated/client/index.js';
import { SQL_TEST_ROLE, testDatabaseUrl } from './db-url';

const apiDir = path.resolve(__dirname, '..');

/** Creates `futuremart_test` when missing and applies the lab migrations to it. */
export default async function globalSetup() {
  const url = testDatabaseUrl();
  const dbName = new URL(url).pathname.replace(/^\//, '');
  const admin = new URL(url);
  admin.pathname = '/postgres';
  admin.search = '';
  const prisma = new PrismaClient({ datasources: { db: { url: admin.toString() } } });
  try {
    const rows = await prisma.$queryRaw<Array<{ n: number }>>`SELECT 1 AS n FROM pg_database WHERE datname = ${dbName}`;
    if (!rows.length) await prisma.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);
    // Read-only role of the SQL console — what apps/lab-api/prisma/sql/sql-reader-role.sql does on the server
    // (roles are cluster-wide; the local test user is a superuser).
    const role = await prisma.$queryRaw<Array<{ n: number }>>`SELECT 1 AS n FROM pg_roles WHERE rolname = ${SQL_TEST_ROLE.name}`;
    if (!role.length) await prisma.$executeRawUnsafe(`CREATE ROLE ${SQL_TEST_ROLE.name} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`);
    await prisma.$executeRawUnsafe(`ALTER ROLE ${SQL_TEST_ROLE.name} WITH LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${SQL_TEST_ROLE.password}'`);
    await prisma.$executeRawUnsafe(`ALTER ROLE ${SQL_TEST_ROLE.name} SET default_transaction_read_only = on`);
    await prisma.$executeRawUnsafe(`ALTER ROLE ${SQL_TEST_ROLE.name} SET search_path = sql_lab`);
  } finally {
    await prisma.$disconnect();
  }
  execSync('npx prisma migrate deploy', { cwd: apiDir, env: { ...process.env, LAB_DATABASE_URL: url }, stdio: 'pipe' });
  // Clean slate for the run (tenants cascade to every table).
  const db = new PrismaClient({ datasources: { db: { url } } });
  try {
    // Grants are in the migration when the role already existed; repeat them for a DB migrated before.
    await db.$executeRawUnsafe(`GRANT USAGE ON SCHEMA sql_lab TO ${SQL_TEST_ROLE.name}`);
    await db.$executeRawUnsafe(`GRANT SELECT ON ALL TABLES IN SCHEMA sql_lab TO ${SQL_TEST_ROLE.name}`);
    await db.$executeRawUnsafe(`GRANT EXECUTE ON FUNCTION sql_lab.current_tenant() TO ${SQL_TEST_ROLE.name}`);
    await db.requestLog.deleteMany({});
    await db.tenant.deleteMany({});
  } finally {
    await db.$disconnect();
  }
}
