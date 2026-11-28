#!/usr/bin/env node
/**
 * Creates an admin-panel user with the read-only CEO role (simplified dashboard /admin/ceo).
 *
 *   cd apps/api
 *   node scripts/create-ceo-user.mjs <email> "<Full name>"
 *
 * - Generates a readable temporary password `Fu-xxxx-xxxx` and sets mustChangePassword = true:
 *   on the first login the CEO is sent to /lms/change-password (the API blocks everything else until then).
 * - Refuses to touch an existing account with the same e-mail (no silent role change / password reset).
 * - Prints the e-mail and the temporary password to stdout only (nothing is written to files or logs).
 *
 * Plain ESM + @prisma/client + bcrypt (no tsx/TypeScript). DATABASE_URL comes from the environment
 * or apps/api/.env. Requires the 20261128070000_ceo_role_payments migration (Role.CEO).
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomInt } from 'node:crypto';
import bcrypt from 'bcrypt';
import { PrismaClient } from '@prisma/client';

const here = dirname(fileURLToPath(import.meta.url));

const [emailArg, ...nameParts] = process.argv.slice(2);
const name = nameParts.join(' ').trim();
const email = (emailArg || '').toLowerCase().trim();
if (!email || !name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Usage: node scripts/create-ceo-user.mjs <email> "<Full name>"');
  process.exit(2);
}

if (!process.env.DATABASE_URL) {
  const envFile = resolve(here, '..', '.env');
  if (existsSync(envFile)) {
    for (const line of readFileSync(envFile, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
}
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set');
  process.exit(2);
}

// Readable: no 0/O/1/l/I look-alikes
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const chunk = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
function tempPassword() {
  // The change-password rules need a letter and a digit: retry until both are present
  for (;;) {
    const p = `Fu-${chunk()}-${chunk()}`;
    if (/\d/.test(p.slice(3))) return p;
  }
}

const prisma = new PrismaClient();
try {
  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true, role: true } });
  if (existing) {
    console.error(`An admin user with e-mail ${email} already exists (role ${existing.role}); nothing changed.`);
    process.exitCode = 1;
  } else {
    const password = tempPassword();
    await prisma.user.create({
      data: {
        email,
        name,
        role: 'CEO',
        password: await bcrypt.hash(password, 10),
        isActive: true,
        mustChangePassword: true,
      },
    });
    console.log(`email:    ${email}`);
    console.log(`password: ${password}`);
    console.log('(temporary: a new password is required at the first login at /admin/login)');
  }
} finally {
  await prisma.$disconnect();
}
