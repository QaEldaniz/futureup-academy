#!/usr/bin/env node
/**
 * LOCAL DB ONLY: creates / refreshes manual-testing accounts, one per role, and writes their
 * credentials to apps/api/LOCAL_TEST_ACCOUNTS.md (git-ignored; never printed).
 *
 *   npm run accounts:local -w apps/api
 *
 *   - QA student       — enrolled in qa-engineering, group QA-01 (demo-qa-group) with open lessons
 *   - Red Team student — enrolled in red-team-offensive (default group)
 *   - QA teacher       — assigned to qa-engineering
 *   - SUPER_ADMIN      — admin panel, full AI conversations
 *   - CEO              — read-only dashboard
 * All with mustChangePassword=false, real (isTest=false) accounts so they appear in analytics.
 * New passwords on every run. Refuses to run unless DATABASE_URL points to localhost.
 */
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomInt } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(here, '..', 'LOCAL_TEST_ACCOUNTS.md');

if (!process.env.DATABASE_URL) {
  const envFile = resolve(here, '..', '.env');
  if (existsSync(envFile)) {
    for (const line of readFileSync(envFile, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
}
let host = '';
try { host = new URL(process.env.DATABASE_URL || '').hostname; } catch {}
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host) || process.env.NODE_ENV === 'production') {
  console.error('✖ Только для локальной БД (DATABASE_URL должен указывать на localhost). Остановлено.');
  process.exit(2);
}

const ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function password() {
  const part = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  let p;
  do p = `Lt-${part()}-${part()}-${part()}`; while (!/[a-z]/.test(p.slice(3)) || !/[A-Z]/.test(p.slice(3)) || !/\d/.test(p));
  return p;
}

const prisma = new PrismaClient();
const QA_SLUG = 'qa-engineering';
const RT_SLUG = 'red-team-offensive';
const QA_GROUP = 'demo-qa-group';

async function course(slug) {
  const c = await prisma.course.findUnique({ where: { slug }, select: { id: true, slug: true } });
  if (!c) throw new Error(`Курс ${slug} не найден в локальной БД`);
  return c;
}

async function student(email, name, courseId, groupId) {
  const pw = password();
  const hash = await bcrypt.hash(pw, 10);
  const s = await prisma.student.upsert({
    where: { email },
    create: { email, name, password: hash, mustChangePassword: false, isActive: true, isTest: false, emailVerified: true, emailNotifications: false },
    update: { name, password: hash, mustChangePassword: false, isActive: true, failedLoginAttempts: 0, lockedUntil: null },
  });
  await prisma.studentCourse.upsert({
    where: { studentId_courseId: { studentId: s.id, courseId } },
    create: { studentId: s.id, courseId, status: 'ACTIVE', startDate: new Date(), groupId },
    update: { status: 'ACTIVE', groupId },
  });
  return pw;
}

async function main() {
  const qa = await course(QA_SLUG);
  const rt = await course(RT_SLUG);

  // QA group with open lessons: open the first 5 published lessons when fewer than 3 are open.
  let qaGroup = await prisma.group.findFirst({ where: { id: QA_GROUP, courseId: qa.id } });
  if (!qaGroup) qaGroup = await prisma.group.create({ data: { id: QA_GROUP, name: 'QA-01', courseId: qa.id } });
  const opened = await prisma.groupLesson.count({ where: { groupId: qaGroup.id, openedAt: { not: null } } });
  if (opened < 3) {
    const lessons = await prisma.lesson.findMany({ where: { courseId: qa.id, isPublished: true }, orderBy: { order: 'asc' }, take: 5, select: { id: true } });
    for (const [i, l] of lessons.entries()) {
      await prisma.groupLesson.upsert({
        where: { groupId_lessonId: { groupId: qaGroup.id, lessonId: l.id } },
        create: { groupId: qaGroup.id, lessonId: l.id, position: i, openedAt: new Date() },
        update: { openedAt: new Date() },
      });
    }
  }
  const openNow = await prisma.groupLesson.count({ where: { groupId: qaGroup.id, openedAt: { not: null } } });

  const rows = [];
  rows.push(['Студент QA', 'qa.student@local.test', await student('qa.student@local.test', 'QA Local Student', qa.id, qaGroup.id), `/az/login → курс ${QA_SLUG}, группа QA-01 (${openNow} открытых уроков)`]);
  rows.push(['Студент Red Team', 'redteam.student@local.test', await student('redteam.student@local.test', 'Red Team Local Student', rt.id, null), `/az/login → курс ${RT_SLUG}`]);

  // Teacher
  {
    const pw = password();
    const hash = await bcrypt.hash(pw, 10);
    const email = 'qa.teacher@local.test';
    const existing = await prisma.teacher.findUnique({ where: { email } });
    const t = existing
      ? await prisma.teacher.update({ where: { email }, data: { password: hash, mustChangePassword: false, isActive: true, failedLoginAttempts: 0, lockedUntil: null } })
      : await prisma.teacher.create({ data: { email, password: hash, nameAz: 'QA Local Teacher', nameRu: 'QA Local Teacher', nameEn: 'QA Local Teacher', isActive: true, isPublic: false, mustChangePassword: false } });
    await prisma.teacherCourse.upsert({
      where: { teacherId_courseId: { teacherId: t.id, courseId: qa.id } },
      create: { teacherId: t.id, courseId: qa.id },
      update: {},
    });
    rows.push(['Учитель QA', email, pw, `/az/login → курс ${QA_SLUG}`]);
  }

  // Admin users
  for (const [label, email, name, role, where] of [
    ['SUPER_ADMIN', 'superadmin@local.test', 'Local Super Admin', 'SUPER_ADMIN', '/admin/login'],
    ['CEO', 'ceo@local.test', 'Local CEO', 'CEO', '/admin/login'],
  ]) {
    const pw = password();
    const hash = await bcrypt.hash(pw, 10);
    await prisma.user.upsert({
      where: { email },
      create: { email, name, role, password: hash, isActive: true, mustChangePassword: false },
      update: { role, password: hash, isActive: true, mustChangePassword: false, failedLoginAttempts: 0, lockedUntil: null },
    });
    rows.push([label, email, pw, where]);
  }

  const md = `# Локальные тестовые аккаунты (НЕ КОММИТИТЬ, только локальная БД)

Сгенерировано: ${new Date().toISOString()} скриптом \`npm run accounts:local -w apps/api\` (пароли меняются при каждом запуске).
Web: http://localhost:3100 при \`npm run dev:subscription\` (или :3000 при обычном \`npm run dev\`).

| Роль | Email | Пароль | Где входить |
|---|---|---|---|
${rows.map((r) => `| ${r.join(' | ')} |`).join('\n')}
`;
  writeFileSync(OUT, md, { mode: 0o600 });
  console.log(`✓ ${rows.length} аккаунтов готово. Логины и пароли: ${OUT}`);
}

main()
  .catch((e) => { console.error('✖', e.message); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
