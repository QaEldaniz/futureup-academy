import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { testDatabaseUrl } from './db-url';

const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Creates the test database when it is missing and applies all migrations to it. */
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
  execSync('npx prisma migrate deploy', {
    cwd: apiDir,
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'pipe',
  });
}
