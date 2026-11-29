import { FastifyInstance, FastifyRequest } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { adminWriteAuth } from '../middleware/auth.middleware.js';
import { auditLog } from '../utils/audit.js';
import { notify, flushPushes } from '../utils/notify.js';
import { perUserRateLimit } from '../utils/rate-limit.js';
import { DEVICE_PLATFORMS } from '../utils/devices.js';
import { MAX_DELETE_NOTE } from '../utils/account-delete-requests.js';
import { APP_CONFIG_DEFAULTS, APP_CONFIG_KEY, compareSemver, resolveAppConfig, type AppConfig } from './app-config.routes.js';

/**
 * Admin side of the mobile app (registered under /api/admin/mobile, page /admin/mobile).
 * ADMIN / SUPER_ADMIN only, reads included (students' devices, deletion requests): adminWriteAuth re-reads
 * the role from the database, so EDITOR, CEO and non-admins get 403.
 *   GET  /config                         → the config the app gets (= GET /api/app/config), defaults, last change
 *   PUT  /config { minVersion, latestVersion, storeUrls: { ios, android }, features } → validated, stored in
 *        SiteSetting "app.config", audited (APP_CONFIG_UPDATED)
 *   GET  /devices/summary                → device counts by platform and app version, last seen
 *   GET  /devices?search&platform&appVersion&page&limit → students with their devices
 *   POST /test-push { studentId, title?, message? } → push to the student's devices through utils/notify.ts
 *        (rate-limited per admin, audited ADMIN_TEST_PUSH)
 *   GET  /delete-requests?status=PENDING|PROCESSED → account deletion requests (pending first)
 *   POST /delete-requests/:id/process { note } → marks the request processed (audited). The data itself is
 *        deleted / anonymised by hand under the school's rules — nothing is deleted here.
 */

export const APP_CONFIG_UPDATED = 'APP_CONFIG_UPDATED';
export const ADMIN_TEST_PUSH = 'ADMIN_TEST_PUSH';
export const ACCOUNT_DELETE_REQUEST_PROCESSED = 'ACCOUNT_DELETE_REQUEST_PROCESSED';
/** Test pushes per admin per minute. */
export const TEST_PUSHES_PER_MINUTE = 5;
export const TEST_PUSH_DEFAULTS = { title: 'FutureUp', message: 'Test bildirişi' };
export const MAX_PUSH_TITLE = 120;
export const MAX_PUSH_MESSAGE = 240;
/** How long a test push request waits for Expo's answer (to report tokens Expo no longer knows). */
const TEST_PUSH_WAIT_MS = 8_000;

// Stricter than what GET /api/app/config accepts (no leading zeros), so a saved value is always served.
const SEMVER = /^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/;
const FEATURE_KEY = /^[a-zA-Z][\w.-]{0,40}$/; // same as app-config.routes.ts
const MAX_FEATURES = 50;
const MAX_URL = 500;

type ValidationError = { code: string; message: string; field?: string };

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function storeUrl(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (s === '') return ''; // no link yet
  if (s.length > MAX_URL) return null;
  try { return new URL(s).protocol === 'https:' ? s : null; } catch { return null; }
}

/** Full config from the admin form → normalized config, or the first error. */
export function validateAppConfig(body: unknown): { config: AppConfig } | { error: ValidationError } {
  if (!isObject(body)) return { error: { code: 'INVALID_BODY', message: 'Body must be a JSON object' } };
  const minVersion = typeof body.minVersion === 'string' ? body.minVersion.trim() : '';
  if (!SEMVER.test(minVersion)) return { error: { code: 'INVALID_MIN_VERSION', message: 'minVersion must be X.Y.Z' } };
  const latestVersion = typeof body.latestVersion === 'string' ? body.latestVersion.trim() : '';
  if (!SEMVER.test(latestVersion)) return { error: { code: 'INVALID_LATEST_VERSION', message: 'latestVersion must be X.Y.Z' } };
  if (compareSemver(latestVersion, minVersion) < 0) {
    return { error: { code: 'LATEST_BELOW_MIN', message: 'latestVersion must not be lower than minVersion' } };
  }
  if (!isObject(body.storeUrls)) return { error: { code: 'INVALID_STORE_URL', message: 'storeUrls must be { ios, android }', field: 'storeUrls' } };
  const storeUrls = { ios: '', android: '' };
  for (const p of ['ios', 'android'] as const) {
    const url = storeUrl(body.storeUrls[p]);
    if (url === null) return { error: { code: 'INVALID_STORE_URL', message: `storeUrls.${p} must be an https URL or empty`, field: p } };
    storeUrls[p] = url;
  }
  if (!isObject(body.features)) return { error: { code: 'INVALID_FEATURES', message: 'features must be an object of booleans', field: 'features' } };
  const entries = Object.entries(body.features);
  if (entries.length > MAX_FEATURES) return { error: { code: 'INVALID_FEATURES', message: `At most ${MAX_FEATURES} feature flags`, field: 'features' } };
  const features: Record<string, boolean> = {};
  for (const [key, value] of entries) {
    if (!FEATURE_KEY.test(key)) return { error: { code: 'INVALID_FEATURE_KEY', message: 'Feature keys: a letter, then letters, digits, _ . - (max 41)', field: key } };
    if (typeof value !== 'boolean') return { error: { code: 'INVALID_FEATURES', message: `features.${key} must be true or false`, field: key } };
    features[key] = value;
  }
  return { config: { minVersion, latestVersion, storeUrls, features } };
}

/** "minVersion", "storeUrls.ios", "features.aiTutor"… that differ. */
function changedPaths(a: AppConfig, b: AppConfig): string[] {
  const out: string[] = [];
  if (a.minVersion !== b.minVersion) out.push('minVersion');
  if (a.latestVersion !== b.latestVersion) out.push('latestVersion');
  for (const p of ['ios', 'android'] as const) if (a.storeUrls[p] !== b.storeUrls[p]) out.push(`storeUrls.${p}`);
  for (const k of new Set([...Object.keys(a.features), ...Object.keys(b.features)])) {
    if (a.features[k] !== b.features[k]) out.push(`features.${k}`);
  }
  return out;
}

async function configView(prisma: PrismaClient) {
  const [row, last] = await Promise.all([
    prisma.siteSetting.findUnique({ where: { key: APP_CONFIG_KEY } }),
    prisma.auditLog.findFirst({ where: { event: APP_CONFIG_UPDATED }, orderBy: { createdAt: 'desc' }, select: { createdAt: true, email: true } }),
  ]);
  return {
    config: resolveAppConfig(row?.value),
    defaults: APP_CONFIG_DEFAULTS,
    stored: !!row,
    lastChange: last ? { at: last.createdAt, by: last.email } : null,
  };
}

// ---------- devices ----------

/** Core X.Y.Z compared numerically; a pre-release (1.2.0-beta) sorts below its release. */
export function compareAppVersions(a: string, b: string): number {
  const pa = /^(\d+)\.(\d+)\.(\d+)(-[^+]*)?/.exec(a);
  const pb = /^(\d+)\.(\d+)\.(\d+)(-[^+]*)?/.exec(b);
  if (!pa || !pb) return a.localeCompare(b);
  for (let i = 1; i <= 3; i++) if (Number(pa[i]) !== Number(pb[i])) return Number(pa[i]) - Number(pb[i]);
  if (!pa[4] !== !pb[4]) return pa[4] ? -1 : 1;
  return (pa[4] || '').localeCompare(pb[4] || '');
}

/** "ExponentPushToken[…a1b2c3]": enough to tell devices apart; the full token is never sent to the browser. */
const maskToken = (token: string) => token.replace(/\[(.*)\]$/, (_m, inner: string) => `[…${inner.slice(-6)}]`);

type DeviceRow = { id: string; userId: string; token: string; platform: string; appVersion: string | null; locale: string; lastSeenAt: Date; createdAt: Date };

/** Devices of existing students (rows left behind by a deleted student are skipped). */
async function studentDevices(prisma: PrismaClient, where: { platform?: string; appVersion?: string | null } = {}) {
  const devices: DeviceRow[] = await prisma.deviceToken.findMany({
    where: { userType: 'student', ...where },
    orderBy: { lastSeenAt: 'desc' },
    select: { id: true, userId: true, token: true, platform: true, appVersion: true, locale: true, lastSeenAt: true, createdAt: true },
  });
  const ids = [...new Set(devices.map((d) => d.userId))];
  const students = ids.length
    ? await prisma.student.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true, isActive: true, isTest: true } })
    : [];
  const byId = new Map(students.map((s) => [s.id, s]));
  return { devices: devices.filter((d) => byId.has(d.userId)), students: byId };
}

const DAY_MS = 24 * 60 * 60 * 1000;

const publicDevice = (d: DeviceRow) => ({
  id: d.id, platform: d.platform, appVersion: d.appVersion, locale: d.locale,
  lastSeenAt: d.lastSeenAt, createdAt: d.createdAt, token: maskToken(d.token),
});

const deleteRequestStatuses = ['PENDING', 'PROCESSED'] as const;

async function adminEmail(prisma: PrismaClient, request: FastifyRequest) {
  const u = await prisma.user.findUnique({ where: { id: request.user.id }, select: { email: true } });
  return u?.email;
}

export async function adminMobileRoutes(server: FastifyInstance) {
  server.addHook('preHandler', adminWriteAuth);

  // ---------- app config ----------

  server.get('/config', async (_request, reply) => {
    return reply.send({ success: true, data: await configView(server.prisma) });
  });

  server.put('/config', async (request, reply) => {
    const result = validateAppConfig(request.body);
    if ('error' in result) return reply.status(400).send({ success: false, ...result.error });

    const row = await server.prisma.siteSetting.findUnique({ where: { key: APP_CONFIG_KEY } });
    const before = resolveAppConfig(row?.value);
    const value = JSON.stringify(result.config);
    await server.prisma.siteSetting.upsert({ where: { key: APP_CONFIG_KEY }, update: { value }, create: { key: APP_CONFIG_KEY, value } });
    const after = resolveAppConfig(value);

    const changed = changedPaths(before, after);
    if (changed.length) {
      await auditLog(server.prisma, request, {
        event: APP_CONFIG_UPDATED,
        userId: request.user.id,
        userType: 'admin',
        email: await adminEmail(server.prisma, request),
        metadata: { changed, before, after },
      });
    }
    return reply.send({ success: true, data: await configView(server.prisma) });
  });

  // ---------- devices ----------

  server.get('/devices/summary', async (_request, reply) => {
    const [{ devices, students }, cfgRow] = await Promise.all([
      studentDevices(server.prisma),
      server.prisma.siteSetting.findUnique({ where: { key: APP_CONFIG_KEY } }),
    ]);
    const { minVersion } = resolveAppConfig(cfgRow?.value);
    const now = Date.now();

    const platforms = new Map<string, { devices: number; students: Set<string> }>();
    const versions = new Map<string, { devices: number; students: Set<string>; platforms: Record<string, number>; lastSeenAt: Date }>();
    let below = 0; const belowStudents = new Set<string>();
    let unknown = 0;
    for (const d of devices) {
      const p = platforms.get(d.platform) ?? { devices: 0, students: new Set<string>() };
      p.devices++; p.students.add(d.userId); platforms.set(d.platform, p);

      const key = d.appVersion ?? '';
      const v = versions.get(key) ?? { devices: 0, students: new Set<string>(), platforms: {}, lastSeenAt: d.lastSeenAt };
      v.devices++; v.students.add(d.userId); v.platforms[d.platform] = (v.platforms[d.platform] || 0) + 1;
      if (d.lastSeenAt > v.lastSeenAt) v.lastSeenAt = d.lastSeenAt;
      versions.set(key, v);

      if (!d.appVersion) unknown++;
      else if (compareAppVersions(d.appVersion, minVersion) < 0) { below++; belowStudents.add(d.userId); }
    }

    return reply.send({
      success: true,
      data: {
        totalDevices: devices.length,
        totalStudents: new Set(devices.map((d) => d.userId)).size,
        activeLast7d: devices.filter((d) => now - d.lastSeenAt.getTime() <= 7 * DAY_MS).length,
        activeLast30d: devices.filter((d) => now - d.lastSeenAt.getTime() <= 30 * DAY_MS).length,
        lastSeenAt: devices[0]?.lastSeenAt ?? null, // sorted by lastSeenAt desc
        minVersion,
        belowMinVersion: { devices: below, students: belowStudents.size },
        unknownVersion: unknown,
        byPlatform: [...DEVICE_PLATFORMS, ...[...platforms.keys()].filter((p) => !(DEVICE_PLATFORMS as readonly string[]).includes(p))]
          .map((platform) => ({ platform, devices: platforms.get(platform)?.devices ?? 0, students: platforms.get(platform)?.students.size ?? 0 })),
        byVersion: [...versions.entries()]
          .sort(([a], [b]) => (!a ? 1 : !b ? -1 : compareAppVersions(b, a)))
          .map(([appVersion, v]) => ({
            appVersion: appVersion || null, devices: v.devices, students: v.students.size, platforms: v.platforms, lastSeenAt: v.lastSeenAt,
          })),
        testStudents: [...new Set(devices.map((d) => d.userId))].filter((id) => students.get(id)?.isTest).length,
      },
    });
  });

  server.get('/devices', async (request, reply) => {
    const q = request.query as { search?: string; platform?: string; appVersion?: string; page?: string; limit?: string };
    if (q.platform && !(DEVICE_PLATFORMS as readonly string[]).includes(q.platform)) {
      return reply.status(400).send({ success: false, code: 'INVALID_PLATFORM', message: 'platform must be ios or android' });
    }
    if (q.appVersion !== undefined && (q.appVersion.length > 32 || !/^(unknown|[\w.+-]+)$/.test(q.appVersion))) {
      return reply.status(400).send({ success: false, code: 'INVALID_APP_VERSION', message: 'appVersion must be a version or "unknown"' });
    }
    const page = Math.max(1, parseInt(q.page || '1', 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(q.limit || '20', 10) || 20));
    const search = (q.search || '').trim().toLowerCase().slice(0, 100);

    const { devices, students } = await studentDevices(server.prisma, {
      ...(q.platform ? { platform: q.platform } : {}),
      ...(q.appVersion ? { appVersion: q.appVersion === 'unknown' ? null : q.appVersion } : {}),
    });
    const rows = new Map<string, { student: NonNullable<ReturnType<typeof students.get>>; devices: DeviceRow[] }>();
    for (const d of devices) { // most recently seen first
      const student = students.get(d.userId)!;
      if (search && !student.name.toLowerCase().includes(search) && !student.email.toLowerCase().includes(search)) continue;
      const r = rows.get(d.userId) ?? { student, devices: [] };
      r.devices.push(d);
      rows.set(d.userId, r);
    }
    const all = [...rows.values()];
    const total = all.length;
    return reply.send({
      success: true,
      data: all.slice((page - 1) * limit, page * limit).map((r) => ({
        student: r.student,
        lastSeenAt: r.devices[0].lastSeenAt,
        devices: r.devices.map(publicDevice),
      })),
      total, page, limit, totalPages: Math.ceil(total / limit),
    });
  });

  // ---------- test push ----------

  server.post('/test-push', { config: { rateLimit: perUserRateLimit(server, 'admin-test-push', TEST_PUSHES_PER_MINUTE) } }, async (request, reply) => {
    const body = (isObject(request.body) ? request.body : {}) as { studentId?: unknown; title?: unknown; message?: unknown };
    if (typeof body.studentId !== 'string' || !body.studentId.trim() || body.studentId.length > 64) {
      return reply.status(400).send({ success: false, code: 'INVALID_STUDENT_ID', message: 'studentId is required' });
    }
    const text = (v: unknown, max: number) => (v === undefined || v === null ? '' : typeof v === 'string' && v.trim().length <= max ? v.trim() : null);
    const title = text(body.title, MAX_PUSH_TITLE);
    if (title === null) return reply.status(400).send({ success: false, code: 'INVALID_TITLE', message: `title: a string of at most ${MAX_PUSH_TITLE} characters` });
    const message = text(body.message, MAX_PUSH_MESSAGE);
    if (message === null) return reply.status(400).send({ success: false, code: 'INVALID_MESSAGE', message: `message: a string of at most ${MAX_PUSH_MESSAGE} characters` });

    const student = await server.prisma.student.findUnique({ where: { id: body.studentId.trim() }, select: { id: true, email: true, isActive: true } });
    if (!student) return reply.status(404).send({ success: false, code: 'STUDENT_NOT_FOUND', message: 'Student not found' });
    if (!student.isActive) return reply.status(409).send({ success: false, code: 'STUDENT_INACTIVE', message: 'The student account is deactivated' });
    const where = { userId: student.id, userType: 'student' };
    const devices = await server.prisma.deviceToken.count({ where });
    if (!devices) return reply.status(409).send({ success: false, code: 'NO_DEVICES', message: 'The student has no registered devices' });

    // The same path as every other push: a Notification (student's bell) + Expo push to the devices
    const [notificationId] = await notify(server.prisma, {
      recipients: [{ userId: student.id, userType: 'student' }],
      type: 'SYSTEM',
      title: title || TEST_PUSH_DEFAULTS.title,
      message: message || TEST_PUSH_DEFAULTS.message,
      link: '/lms/student',
    });
    // Wait (bounded) for Expo's answer: tokens it no longer knows are deleted by notify()
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([flushPushes(), new Promise((r) => { timer = setTimeout(r, TEST_PUSH_WAIT_MS); })]);
    clearTimeout(timer);
    const removed = Math.max(0, devices - (await server.prisma.deviceToken.count({ where })));

    await auditLog(server.prisma, request, {
      event: ADMIN_TEST_PUSH,
      userId: request.user.id,
      userType: 'admin',
      email: await adminEmail(server.prisma, request),
      metadata: { studentId: student.id, studentEmail: student.email, notificationId, devices, removed },
    });
    return reply.send({ success: true, data: { notificationId, devices, removed } });
  });

  // ---------- account deletion requests ----------

  server.get('/delete-requests', async (request, reply) => {
    const { status } = request.query as { status?: string };
    if (status !== undefined && !(deleteRequestStatuses as readonly string[]).includes(status)) {
      return reply.status(400).send({ success: false, code: 'INVALID_STATUS', message: 'status must be PENDING or PROCESSED' });
    }
    const [rows, counts] = await Promise.all([
      server.prisma.accountDeleteRequest.findMany({
        where: status ? { status: status as typeof deleteRequestStatuses[number] } : {},
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }], // PENDING first
        take: 500,
      }),
      server.prisma.accountDeleteRequest.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);
    const studentIds = [...new Set(rows.map((r) => r.studentId))];
    const adminIds = [...new Set(rows.map((r) => r.processedById).filter((v): v is string => !!v))];
    const [students, admins] = await Promise.all([
      studentIds.length ? server.prisma.student.findMany({ where: { id: { in: studentIds } }, select: { id: true, isActive: true } }) : [],
      adminIds.length ? server.prisma.user.findMany({ where: { id: { in: adminIds } }, select: { id: true, name: true, email: true } }) : [],
    ]);
    const studentById = new Map(students.map((s) => [s.id, s]));
    const adminById = new Map(admins.map((a) => [a.id, a]));
    const countOf = (s: string) => counts.find((c) => c.status === s)?._count._all ?? 0;
    return reply.send({
      success: true,
      data: rows.map((r) => deleteRequestView(r, studentById.get(r.studentId), r.processedById ? adminById.get(r.processedById) : undefined)),
      counts: { PENDING: countOf('PENDING'), PROCESSED: countOf('PROCESSED') },
    });
  });

  server.post('/delete-requests/:id/process', async (request, reply) => {
    const { id } = request.params as { id: string };
    const raw = (isObject(request.body) ? request.body : {}).note;
    const note = typeof raw === 'string' ? raw.trim() : '';
    if (!note || note.length > MAX_DELETE_NOTE) {
      return reply.status(400).send({ success: false, code: 'INVALID_NOTE', message: `note is required (at most ${MAX_DELETE_NOTE} characters)` });
    }
    // Only a PENDING request changes (atomic: two admins at once → one of them gets 409)
    const { count } = await server.prisma.accountDeleteRequest.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: 'PROCESSED', processedAt: new Date(), processedById: request.user.id, note, pendingStudentId: null },
    });
    const row = await server.prisma.accountDeleteRequest.findUnique({ where: { id } });
    if (!row) return reply.status(404).send({ success: false, code: 'NOT_FOUND', message: 'Request not found' });
    if (!count) return reply.status(409).send({ success: false, code: 'ALREADY_PROCESSED', message: 'The request is already processed' });

    await auditLog(server.prisma, request, {
      event: ACCOUNT_DELETE_REQUEST_PROCESSED,
      userId: request.user.id,
      userType: 'admin',
      email: await adminEmail(server.prisma, request),
      metadata: { requestId: row.id, studentId: row.studentId, studentEmail: row.email, note },
    });
    const [student, admin] = await Promise.all([
      server.prisma.student.findUnique({ where: { id: row.studentId }, select: { id: true, isActive: true } }),
      server.prisma.user.findUnique({ where: { id: request.user.id }, select: { id: true, name: true, email: true } }),
    ]);
    return reply.send({ success: true, data: deleteRequestView(row, student ?? undefined, admin ?? undefined) });
  });
}

function deleteRequestView(
  r: { id: string; studentId: string; email: string; name: string; reason: string | null; status: string; createdAt: Date; processedAt: Date | null; note: string | null },
  student: { isActive: boolean } | undefined,
  processedBy: { id: string; name: string; email: string } | undefined,
) {
  return {
    id: r.id,
    status: r.status,
    requestedAt: r.createdAt,
    reason: r.reason,
    // name / e-mail as at the time of the request; `exists: false` once the account was deleted
    student: { id: r.studentId, name: r.name, email: r.email, exists: !!student, isActive: student?.isActive ?? false },
    processedAt: r.processedAt,
    processedBy: processedBy ?? null,
    note: r.note,
  };
}
