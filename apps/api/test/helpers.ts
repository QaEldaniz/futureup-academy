import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';

// See test/setup.ts: the placeholder key was only needed while the app modules were imported.
delete process.env.RESEND_API_KEY;

export type App = FastifyInstance;

export async function buildTestApp(): Promise<App> {
  const app = await buildApp();
  await app.ready();
  return app;
}

/** Empties every table of the test database (except the migrations journal). */
export async function resetDb(prisma: PrismaClient) {
  const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (!tables.length) return;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
}

/** One school NAT: every client of the tests comes from the same public IP, like a classroom in prod. */
export const SCHOOL_IP = '10.20.30.40';
/** A random IPv4 address (only for tests that need distinct clients). */
export const randomIp = () => `10.${crypto.randomInt(255)}.${crypto.randomInt(255)}.${1 + crypto.randomInt(250)}`;

export const PASSWORD = 'Secret123';
const hashCache = new Map<string, string>();
async function hash(pw: string) {
  if (!hashCache.has(pw)) hashCache.set(pw, await bcrypt.hash(pw, 4));
  return hashCache.get(pw)!;
}

let seq = 0;
const uniq = () => `${Date.now().toString(36)}${(seq++).toString(36)}${crypto.randomBytes(2).toString('hex')}`;

export async function createStudent(prisma: PrismaClient, data: Partial<{
  email: string; name: string; password: string | null; isActive: boolean; mustChangePassword: boolean; isTest: boolean; xpTotal: number; emailVerified: boolean;
}> = {}) {
  const { password = PASSWORD, ...rest } = data;
  return prisma.student.create({
    data: {
      name: 'Test Student',
      email: `student-${uniq()}@test.local`,
      emailVerified: true,
      password: password === null ? null : await hash(password),
      ...rest,
    },
  });
}

export async function createAdmin(prisma: PrismaClient, data: Partial<{ email: string; role: 'SUPER_ADMIN' | 'ADMIN' | 'EDITOR' }> = {}) {
  return prisma.user.create({
    data: { name: 'Admin', email: data.email || `admin-${uniq()}@test.local`, password: await hash(PASSWORD), role: data.role || 'ADMIN' },
  });
}

export async function createTeacher(prisma: PrismaClient) {
  return prisma.teacher.create({
    data: { nameAz: 'Müəllim', nameRu: 'Учитель', nameEn: 'Teacher', email: `teacher-${uniq()}@test.local`, password: await hash(PASSWORD) },
  });
}

export async function createCourse(prisma: PrismaClient, opts: { lessons?: number; publish?: boolean; teacherId?: string } = {}) {
  const id = uniq();
  const category = await prisma.category.create({ data: { nameAz: 'Kat', nameRu: 'Кат', nameEn: 'Cat', slug: `cat-${id}` } });
  const course = await prisma.course.create({
    data: {
      slug: `course-${id}`, titleAz: 'Kurs', titleRu: 'Курс', titleEn: 'Course',
      descAz: '-', descRu: '-', descEn: '-', duration: '3 ay', categoryId: category.id,
    },
  });
  const lessons = [];
  for (let i = 0; i < (opts.lessons ?? 0); i++) {
    lessons.push(await prisma.lesson.create({
      data: {
        courseId: course.id, titleAz: `Dərs ${i + 1}`, titleRu: `Урок ${i + 1}`, titleEn: `Lesson ${i + 1}`,
        order: i + 1, isPublished: opts.publish ?? true,
      },
    }));
  }
  if (opts.teacherId) await prisma.teacherCourse.create({ data: { teacherId: opts.teacherId, courseId: course.id } });
  return { course, lessons };
}

export async function enroll(prisma: PrismaClient, studentId: string, courseId: string, groupId: string | null = null) {
  return prisma.studentCourse.create({ data: { studentId, courseId, status: 'ACTIVE', startDate: new Date(), groupId } });
}

/**
 * Puts every enrollment of the course that has no group into the course group «Main» (created on first use)
 * and opens the lessons for that group (what the admin + teacher do: assign a group, then «Уроки группы»).
 * There is no default group: students without a group see no lessons.
 */
export async function openLessonsForUngrouped(prisma: PrismaClient, courseId: string, lessonIds: string[]) {
  const { syncGroupLessons } = await import('../src/utils/lesson-access.js');
  const g = (await prisma.group.findFirst({ where: { courseId, name: 'Main' } }))
    ?? (await prisma.group.create({ data: { courseId, name: 'Main' } }));
  await prisma.studentCourse.updateMany({ where: { courseId, groupId: null }, data: { groupId: g.id } });
  await syncGroupLessons(prisma, g.id, courseId);
  await prisma.groupLesson.updateMany({ where: { groupId: g.id, lessonId: { in: lessonIds } }, data: { openedAt: new Date() } });
  return g;
}

/** Access token (Bearer) for a user, without going through the login endpoint. */
export function bearer(app: App, id: string, type: 'admin' | 'teacher' | 'student' | 'parent', role = type as string) {
  return { authorization: `Bearer ${app.jwt.sign({ id, role, type })}` };
}

export const MOBILE = { 'x-client': 'mobile', 'x-app-version': '1.0.0', 'user-agent': 'FutureUpApp/1.0.0 (iOS 18)' };

/** Cookie jar helpers for web-style (cookie) requests. */
export function cookiesOf(res: { cookies: Array<{ name: string; value: string }> }) {
  return Object.fromEntries(res.cookies.map((c) => [c.name, c.value])) as Record<string, string>;
}

export async function webLogin(app: App, email: string, password = PASSWORD) {
  const res = await app.inject({ method: 'POST', url: '/api/auth/unified-login', payload: { email, password }, remoteAddress: SCHOOL_IP });
  return { res, cookies: cookiesOf(res) };
}
