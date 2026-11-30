import { execSync } from 'node:child_process';
import path from 'node:path';
import { PrismaClient } from '../generated/client/index.js';
import { testDatabaseUrl } from './db-url';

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
  } finally {
    await prisma.$disconnect();
  }
  execSync('npx prisma migrate deploy', { cwd: apiDir, env: { ...process.env, LAB_DATABASE_URL: url }, stdio: 'pipe' });
  // Clean slate for the run (tenants cascade to every table).
  const db = new PrismaClient({ datasources: { db: { url } } });
  try {
    await db.requestLog.deleteMany({});
    await db.tenant.deleteMany({});
  } finally {
    await db.$disconnect();
  }
}
