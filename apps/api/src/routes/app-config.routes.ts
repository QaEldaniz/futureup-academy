import { FastifyInstance } from 'fastify';

/**
 * GET /api/app/config (public) — remote config of the mobile app:
 *   { minVersion, latestVersion, storeUrls: { ios, android }, features: { [key]: boolean } }
 * Stored as JSON in SiteSetting "app.config" (edited in the admin settings, PUT /api/admin/settings
 * { "app.config": "<json>" }) and merged over the code defaults below. Unknown fields and values of
 * the wrong type are ignored, so a broken setting can never break the app start.
 */

export const APP_CONFIG_KEY = 'app.config';

export interface AppConfig {
  minVersion: string;
  latestVersion: string;
  storeUrls: { ios: string; android: string };
  features: Record<string, boolean>;
}

export const APP_CONFIG_DEFAULTS: AppConfig = {
  minVersion: '1.0.0',
  latestVersion: '1.0.0',
  storeUrls: { ios: '', android: '' },
  features: {
    habit: true,
    reminders: true,
    widget: true,
    aiTutor: false,
    messages: false,
    // push texts with content (message text, grades); off = generic texts
    pushPreviews: false,
  },
};

const SEMVER = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const FEATURE_KEY = /^[a-zA-Z][\w.-]{0,40}$/;
const MAX_FEATURES = 50;

const httpsUrl = (v: unknown): v is string => {
  if (typeof v !== 'string' || v.length > 500) return false;
  try { return new URL(v).protocol === 'https:'; } catch { return false; }
};

/** Defaults overlaid with the valid parts of the stored JSON. */
export function resolveAppConfig(raw: string | null | undefined): AppConfig {
  const cfg: AppConfig = structuredClone(APP_CONFIG_DEFAULTS);
  if (!raw) return cfg;
  let v: any;
  try { v = JSON.parse(raw); } catch { return cfg; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return cfg;
  if (typeof v.minVersion === 'string' && SEMVER.test(v.minVersion)) cfg.minVersion = v.minVersion;
  if (typeof v.latestVersion === 'string' && SEMVER.test(v.latestVersion)) cfg.latestVersion = v.latestVersion;
  if (v.storeUrls && typeof v.storeUrls === 'object') {
    if (httpsUrl(v.storeUrls.ios)) cfg.storeUrls.ios = v.storeUrls.ios;
    if (httpsUrl(v.storeUrls.android)) cfg.storeUrls.android = v.storeUrls.android;
  }
  if (v.features && typeof v.features === 'object' && !Array.isArray(v.features)) {
    for (const [k, val] of Object.entries(v.features).slice(0, MAX_FEATURES)) {
      if (FEATURE_KEY.test(k) && typeof val === 'boolean') cfg.features[k] = val;
    }
  }
  // latestVersion is never below minVersion
  if (compareSemver(cfg.latestVersion, cfg.minVersion) < 0) cfg.latestVersion = cfg.minVersion;
  return cfg;
}

export function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
}

export async function appConfigRoutes(server: FastifyInstance) {
  server.get('/config', async (_request, reply) => {
    const row = await server.prisma.siteSetting.findUnique({ where: { key: APP_CONFIG_KEY } });
    reply.header('Cache-Control', 'public, max-age=300');
    return reply.send({ success: true, data: resolveAppConfig(row?.value) });
  });
}
