import { FastifyInstance } from 'fastify';
import { studentAuth } from '../middleware/auth.middleware.js';
import { perUserRateLimit } from '../utils/rate-limit.js';
import { isViewAs, READ_ONLY_VIEW } from '../utils/view-as.js';
import {
  DEVICE_PLATFORMS, MAX_DEVICES_PER_USER, isExpoPushToken, normalizeLocale, removeDevice,
} from '../utils/devices.js';

/** Device registrations / removals per student per minute. */
export const DEVICES_PER_MINUTE = 20;

/**
 * Push-token registration of the mobile app (students only). Registered under /api/devices.
 *   POST   /            { token, platform, appVersion?, locale? } → 200 upsert by token
 *   GET    /            → this user's devices
 *   DELETE /:token      → 204 (idempotent; only the caller's own token is removed)
 */

/** ExponentPushToken[abcd…wxyz]: enough to recognise a device, useless for sending pushes. */
export function maskPushToken(token: string): string {
  const m = /^(Expo(?:nent)?PushToken)\[(.*)\]$/.exec(token);
  if (!m) return '***';
  const inner = m[2];
  return `${m[1]}[${inner.length <= 8 ? '…' : `${inner.slice(0, 4)}…${inner.slice(-4)}`}]`;
}

const publicDevice = (d: { token: string; platform: string; appVersion: string | null; locale: string; lastSeenAt: Date; createdAt: Date }) => ({
  token: maskPushToken(d.token), platform: d.platform, appVersion: d.appVersion, locale: d.locale, lastSeenAt: d.lastSeenAt, createdAt: d.createdAt,
});

export async function deviceRoutes(server: FastifyInstance) {
  server.addHook('preHandler', studentAuth);
  // Push devices are personal: never visible or changeable in "view as student" mode (GET included)
  server.addHook('preHandler', async (request, reply) => {
    if (reply.sent) return;
    if (isViewAs(request) || request.user?.viewAs) {
      return reply.status(403).send({ success: false, code: READ_ONLY_VIEW, message: 'Not available in view-as mode' });
    }
  });

  const devicesRateLimit = { config: { rateLimit: perUserRateLimit(server, 'devices', DEVICES_PER_MINUTE) } };

  server.post('/', devicesRateLimit, async (request, reply) => {
    const { id, type } = request.user;
    const body = (request.body || {}) as { token?: unknown; platform?: unknown; appVersion?: unknown; locale?: unknown };

    if (!isExpoPushToken(body.token)) {
      return reply.status(400).send({ success: false, code: 'INVALID_PUSH_TOKEN', message: 'token must be an Expo push token' });
    }
    if (typeof body.platform !== 'string' || !(DEVICE_PLATFORMS as readonly string[]).includes(body.platform)) {
      return reply.status(400).send({ success: false, code: 'INVALID_PLATFORM', message: 'platform must be ios or android' });
    }
    if (body.appVersion !== undefined && body.appVersion !== null
      && (typeof body.appVersion !== 'string' || !/^\d+\.\d+\.\d+([-+][\w.-]+)?$/.test(body.appVersion) || body.appVersion.length > 32)) {
      return reply.status(400).send({ success: false, code: 'INVALID_APP_VERSION', message: 'appVersion must be SemVer (1.2.3)' });
    }
    let locale = normalizeLocale(body.locale);
    if (body.locale !== undefined && body.locale !== null && !locale) {
      return reply.status(400).send({ success: false, code: 'INVALID_LOCALE', message: 'locale must be az, ru or en' });
    }
    locale ||= normalizeLocale(request.headers['accept-language']) || 'az';

    const now = new Date();
    const data = {
      userId: id, userType: type, platform: body.platform,
      // the session (refresh-token family) of the access token: the device goes away with it
      family: request.user.sid ?? null,
      appVersion: (body.appVersion as string | null | undefined) ?? null, locale, lastSeenAt: now,
    };
    // Upsert by token: the same phone may move to another account (logout → login of someone else)
    const device = await server.prisma.deviceToken.upsert({
      where: { token: body.token },
      create: { token: body.token, ...data },
      update: data,
    });

    // Keep the most recently seen devices only
    const extra = await server.prisma.deviceToken.findMany({
      where: { userId: id, userType: type },
      orderBy: { lastSeenAt: 'desc' },
      skip: MAX_DEVICES_PER_USER,
      select: { id: true },
    });
    if (extra.length) await server.prisma.deviceToken.deleteMany({ where: { id: { in: extra.map((e) => e.id) } } });

    return reply.send({ success: true, data: publicDevice(device) });
  });

  server.get('/', async (request, reply) => {
    const { id, type } = request.user;
    const devices = await server.prisma.deviceToken.findMany({ where: { userId: id, userType: type }, orderBy: { lastSeenAt: 'desc' } });
    return reply.send({ success: true, data: devices.map(publicDevice) });
  });

  server.delete('/:token', devicesRateLimit, async (request, reply) => {
    const { id, type } = request.user;
    const { token } = request.params as { token: string };
    await removeDevice(server.prisma, token, id, type);
    return reply.status(204).send();
  });
}
