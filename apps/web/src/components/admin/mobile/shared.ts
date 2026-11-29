/**
 * Types, API client and helpers of the «Мобильное приложение» admin page (/admin/mobile).
 * API: /api/admin/mobile/* (apps/api/src/routes/admin-mobile.routes.ts) and the public GET /api/app/config.
 * Strings: lib/admin-translations.ts, section `mobile`.
 */
import { authFetch } from '@/lib/auth-fetch';
import { API_URL } from '@/lib/constants';
import { intlLocale } from '@/components/admin/ceo/shared';

export type MobileT = Record<string, string>;

export interface AppConfig {
  minVersion: string;
  latestVersion: string;
  storeUrls: { ios: string; android: string };
  features: Record<string, boolean>;
}

export interface ConfigView {
  config: AppConfig;
  defaults: AppConfig;
  stored: boolean;
  lastChange: { at: string; by: string | null } | null;
}

export interface DevicesSummary {
  totalDevices: number;
  totalStudents: number;
  activeLast7d: number;
  activeLast30d: number;
  lastSeenAt: string | null;
  minVersion: string;
  belowMinVersion: { devices: number; students: number };
  unknownVersion: number;
  byPlatform: Array<{ platform: string; devices: number; students: number }>;
  byVersion: Array<{ appVersion: string | null; devices: number; students: number; platforms: Record<string, number>; lastSeenAt: string }>;
  testStudents: number;
}

export interface DeviceView {
  id: string;
  platform: string;
  appVersion: string | null;
  locale: string;
  lastSeenAt: string;
  createdAt: string;
  token: string; // masked: ExponentPushToken[…a1b2c3]
}

export interface MobileStudent { id: string; name: string; email: string; isActive: boolean; isTest: boolean }

export interface StudentDevicesRow { student: MobileStudent; lastSeenAt: string; devices: DeviceView[] }

export interface DeleteRequestView {
  id: string;
  status: 'PENDING' | 'PROCESSED';
  requestedAt: string;
  reason: string | null;
  student: { id: string; name: string; email: string; exists: boolean; isActive: boolean };
  processedAt: string | null;
  processedBy: { id: string; name: string; email: string } | null;
  note: string | null;
}

// ---------- API ----------

/** Same base as lib/api.ts: in the browser on localhost the Next.js /api rewrite, otherwise the API URL. */
const apiBase = () => (typeof window !== 'undefined' && API_URL.includes('localhost') ? '/api' : API_URL);

/** Error of the API with its `code` (e.g. NO_DEVICES), so the UI can show a translated text. */
export class MobileApiError extends Error {
  constructor(public status: number, public code: string | undefined, message: string) {
    super(message);
  }
}

/** Cookie session + CSRF + one refresh on 401 (lib/auth-fetch.ts). `path` starts after /api. */
export async function mobileApi<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const res = await authFetch(`${apiBase()}${path}`, {
    ...rest,
    ...(json !== undefined ? { body: JSON.stringify(json), headers: { 'Content-Type': 'application/json', ...(rest.headers as Record<string, string>) } } : {}),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body?.success === false) {
    throw new MobileApiError(res.status, body?.code, body?.message || `HTTP ${res.status}`);
  }
  return body as T;
}

/** Translated text of an API error (falls back to its message). */
export function errorText(err: unknown, t: MobileT, codes: Record<string, string> = {}): string {
  if (err instanceof MobileApiError) {
    if (err.code && codes[err.code]) return codes[err.code];
    if (err.status === 429 && codes['429']) return codes['429'];
    return err.message || t.error;
  }
  return t.error;
}

// ---------- validation (same rules as the API) ----------

/** X.Y.Z without leading zeros (the API refuses anything else). */
export const SEMVER = /^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/;
export const FEATURE_KEY = /^[a-zA-Z][\w.-]{0,40}$/;
export const MAX_FEATURES = 50;

export function isStoreUrl(v: string): boolean {
  const s = v.trim();
  if (s === '') return true;
  if (s.length > 500) return false;
  try { return new URL(s).protocol === 'https:'; } catch { return false; }
}

/** Core X.Y.Z compared numerically; a pre-release (1.2.0-beta) sorts below its release. */
export function compareVersions(a: string, b: string): number {
  const pa = /^(\d+)\.(\d+)\.(\d+)(-[^+]*)?/.exec(a);
  const pb = /^(\d+)\.(\d+)\.(\d+)(-[^+]*)?/.exec(b);
  if (!pa || !pb) return a.localeCompare(b);
  for (let i = 1; i <= 3; i++) if (Number(pa[i]) !== Number(pb[i])) return Number(pa[i]) - Number(pb[i]);
  if (!pa[4] !== !pb[4]) return pa[4] ? -1 : 1;
  return (pa[4] || '').localeCompare(pb[4] || '');
}

/** Devices / students whose known app version is below `minVersion` (from the summary by version). */
export function belowVersion(summary: DevicesSummary | null, minVersion: string) {
  if (!summary || !SEMVER.test(minVersion)) return { devices: 0, students: 0 };
  let devices = 0; let students = 0;
  for (const v of summary.byVersion) {
    if (v.appVersion && compareVersions(v.appVersion, minVersion) < 0) { devices += v.devices; students += v.students; }
  }
  return { devices, students }; // a student on two old versions is counted twice — fine for a warning
}

// ---------- formatting ----------

export function dateTime(iso: string | null | undefined, locale: string): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat(intlLocale(locale), {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Baku',
  }).format(new Date(iso));
}

/** "Устройств: {n}" → "Устройств: 3". */
export const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_m, k: string) => String(vars[k] ?? ''));

export const PLATFORM_LABEL: Record<string, string> = { ios: 'iOS', android: 'Android' };

export const card = 'bg-white dark:bg-[#141927]/60 border border-gray-200 dark:border-gray-800/50 rounded-2xl p-5';
export const input = 'w-full px-3 py-2 rounded-xl bg-gray-50 dark:bg-gray-900/50 border border-gray-200 dark:border-gray-700/50 text-sm text-gray-900 dark:text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-primary-500/50 focus:border-primary-500/50 transition-all';
export const inputError = 'border-red-500/60 focus:ring-red-500/40 focus:border-red-500/60';
export const btnPrimary = 'inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-primary-500 hover:bg-primary-600 text-white text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed';
export const btnGhost = 'inline-flex items-center gap-2 px-3 py-2 rounded-xl text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800/60 transition-colors disabled:opacity-50';
