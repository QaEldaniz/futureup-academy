#!/usr/bin/env node
/**
 * Creates (or updates) the school's test student account: «Тестовый студент», test.student@futureup.az.
 *
 *   cd apps/api
 *   node scripts/create-test-student.mjs [--reset-password]
 *
 * Plain ESM + @prisma/client + bcrypt (no tsx), runs on prod next to dist/.
 * DATABASE_URL comes from the environment or apps/api/.env.
 *
 * Student.isTest = true:
 *  - every lesson / module exam / trainer question of the enrolled courses is open (utils/lesson-access.ts);
 *  - the account is excluded from every statistic and staff list (admin overview, teacher lists, groups,
 *    quiz/assignment stats, ratings, activity and AI analytics, AI dialog feed by default);
 *  - it is enrolled (ACTIVE, no real group) in EVERY course, including inactive ones. The API keeps this
 *    up to date by itself (studentAuth -> syncTestStudentEnrollments), so courses created later appear
 *    automatically; running this script again also enrolls them right away.
 *
 * Idempotent. A new account gets a random temporary password (must be changed on first login).
 * For an existing account the password is reset only with --reset-password.
 * The password is printed to stdout only (never written to a file).
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomInt } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';

const here = dirname(fileURLToPath(import.meta.url));
const RESET = process.argv.slice(2).includes('--reset-password');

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

const EMAIL = 'test.student@futureup.az';
const NAME = 'Тестовый студент';

// Readable temporary password: Fu-xxxx-xxxx (no look-alike characters 0/O, 1/l/I)
const ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function tempPassword() {
  const part = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  let p;
  do p = `Fu-${part()}-${part()}`; while (!/[a-zA-Z]/.test(p.slice(3)) || !/\d/.test(p));
  return p;
}

const prisma = new PrismaClient();

async function main() {
  const existing = await prisma.student.findUnique({ where: { email: EMAIL } });
  let password = null;
  let student;

  if (!existing) {
    password = tempPassword();
    student = await prisma.student.create({
      data: {
        name: NAME,
        email: EMAIL,
        password: await bcrypt.hash(password, 10),
        mustChangePassword: true,
        isActive: true,
        isTest: true,
        emailVerified: true,
        emailNotifications: false, // no mail to a non-existent mailbox
      },
    });
    console.log(`Created test student ${student.id}`);
  } else {
    const data = { isTest: true, isActive: true, emailNotifications: false, failedLoginAttempts: 0, lockedUntil: null };
    if (RESET || !existing.password) {
      password = tempPassword();
      data.password = await bcrypt.hash(password, 10);
      data.mustChangePassword = true;
    }
    student = await prisma.student.update({ where: { id: existing.id }, data });
    console.log(`Updated test student ${student.id}${password ? ' (password reset)' : ''}`);
  }

  // Enroll in every course (including inactive). Existing enrollments: ACTIVE, out of any real group.
  const courses = await prisma.course.findMany({ select: { id: true, slug: true } });
  const enrolled = await prisma.studentCourse.findMany({ where: { studentId: student.id }, select: { courseId: true } });
  const have = new Set(enrolled.map((e) => e.courseId));
  const missing = courses.filter((c) => !have.has(c.id));
  if (missing.length) {
    await prisma.studentCourse.createMany({
      data: missing.map((c) => ({ studentId: student.id, courseId: c.id, status: 'ACTIVE', startDate: new Date(), groupId: null })),
      skipDuplicates: true,
    });
  }
  await prisma.studentCourse.updateMany({ where: { studentId: student.id }, data: { status: 'ACTIVE', groupId: null } });
  await prisma.student.update({ where: { id: student.id }, data: { groupId: null } }); // legacy column
  console.log(`Courses: ${courses.length} (newly enrolled: ${missing.length})`);
  if (!courses.some((c) => c.slug === 'qa-engineering')) console.log('Note: course "qa-engineering" was not found');

  console.log('');
  console.log(`Email:    ${EMAIL}`);
  if (password) console.log(`Password: ${password}   (temporary, must be changed on first login)`);
  else console.log('Password: unchanged (run with --reset-password to issue a new temporary one)');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
