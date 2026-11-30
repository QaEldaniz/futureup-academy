import { createHmac, randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';

/**
 * FutureMart training stand (apps/lab-api, separate DB) ↔ LMS, server-to-server.
 *
 * Every call is HMAC-SHA256-signed with LAB_LMS_SHARED_SECRET (never sent to the browser):
 *   X-Lab-Signature: sha256=<hex HMAC(secret, raw JSON body)>, body carries { ts, nonce }.
 * lab-api rejects a bad signature, |now − ts| > 120 s and a reused nonce (apps/lab-api/src/lib/lms-auth.ts).
 *
 * Env:
 *   FUTUREMART_API_URL     — lab-api origin reachable from this server (e.g. http://127.0.0.1:4100)
 *   LAB_LMS_SHARED_SECRET  — same value as in apps/lab-api/.env (≥ 32 chars)
 *   FUTUREMART_STAGE_URL   — public stage storefront (default https://lab-stage.salesbot.az)
 *   FUTUREMART_PROD_URL    — public prod storefront  (default https://lab.salesbot.az)
 */

export const FUTUREMART_COURSES_KEY = 'futuremart.courses';
export const DEFAULT_FUTUREMART_COURSES = ['qa-engineering'];
export const LEVELS = ['green', 'blue', 'purple', 'yellow'] as const;
export const VERDICTS = ['found', 'duplicate', 'not_a_bug', 'unknown'] as const;
export type Verdict = (typeof VERDICTS)[number];
export const RELEASES = ['1.0', '1.1', '1.2'] as const;
/** LMS-side copy of the group release (lab-api is the source of truth for tenants). */
export const groupReleaseKey = (groupId: string) => `_private.futuremart.release.${groupId}`;

const LESSON_CODE_RE = /<!-- qa-import:([^ ]+) -->/;
export const lessonCode = (teacherGuide: string | null | undefined) => (teacherGuide ? LESSON_CODE_RE.exec(teacherGuide)?.[1] ?? null : null);

const trimSlash = (s: string) => s.replace(/\/+$/, '');

export function futuremartConfig() {
  const secret = process.env.LAB_LMS_SHARED_SECRET || '';
  const apiUrl = process.env.FUTUREMART_API_URL ? trimSlash(process.env.FUTUREMART_API_URL) : '';
  return {
    enabled: !!apiUrl && secret.length >= 32,
    apiUrl,
    secret,
    stageUrl: trimSlash(process.env.FUTUREMART_STAGE_URL || 'https://lab-stage.salesbot.az'),
    prodUrl: trimSlash(process.env.FUTUREMART_PROD_URL || 'https://lab.salesbot.az'),
  };
}

export function publicLinks(locale = 'az') {
  const c = futuremartConfig();
  return {
    stageUrl: `${c.stageUrl}/${locale}`,
    prodUrl: `${c.prodUrl}/${locale}`,
    docsUrl: `${c.stageUrl}/api/lab/docs`,
  };
}

export class LabError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message);
  }
}

export function signLabBody(secret: string, raw: string) {
  return `sha256=${createHmac('sha256', secret).update(raw, 'utf8').digest('hex')}`;
}

/** Signed POST to lab-api (`path` under /api/lab). Throws LabError on any failure. */
export async function labCall<T = any>(path: string, body: Record<string, unknown>, opts: { tenantToken?: string; signed?: boolean } = {}): Promise<T> {
  const c = futuremartConfig();
  if (!c.enabled) throw new LabError(503, 'FUTUREMART_DISABLED', 'FutureMart integration is not configured');
  const signed = opts.signed !== false;
  const raw = JSON.stringify(signed ? { ...body, ts: Math.floor(Date.now() / 1000), nonce: randomBytes(16).toString('hex') } : body);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (signed) headers['x-lab-signature'] = signLabBody(c.secret, raw);
  if (opts.tenantToken) headers['x-lab-tenant'] = opts.tenantToken;
  let res: Response;
  try {
    res = await fetch(`${c.apiUrl}/api/lab${path}`, { method: 'POST', headers, body: raw, signal: AbortSignal.timeout(15_000) });
  } catch (err) {
    throw new LabError(502, 'FUTUREMART_UNAVAILABLE', `FutureMart is unavailable: ${(err as Error).message}`);
  }
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* empty body */
  }
  if (!res.ok) {
    throw new LabError(502, 'FUTUREMART_ERROR', `FutureMart answered ${res.status}: ${data?.error?.code ?? 'error'}`);
  }
  return data as T;
}

/** Course slugs with FutureMart enabled (SiteSetting `futuremart.courses` = JSON array, default ["qa-engineering"]). */
export async function futuremartCourseSlugs(prisma: PrismaClient): Promise<string[]> {
  const row = await prisma.siteSetting.findUnique({ where: { key: FUTUREMART_COURSES_KEY } });
  if (!row) return DEFAULT_FUTUREMART_COURSES;
  try {
    const v = JSON.parse(row.value);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : DEFAULT_FUTUREMART_COURSES;
  } catch {
    return DEFAULT_FUTUREMART_COURSES;
  }
}

export async function isFutureMartCourse(prisma: PrismaClient, courseId: string) {
  const course = await prisma.course.findUnique({ where: { id: courseId }, select: { slug: true } });
  if (!course) return false;
  return (await futuremartCourseSlugs(prisma)).includes(course.slug);
}

export interface HandoffInput {
  lmsUserId: string;
  role: 'student' | 'teacher';
  displayName: string;
  courseId: string;
  groupId: string | null;
  release?: string;
}

export interface HandoffResult {
  tenant: { id: string; release: string };
  tenantToken: string;
  expiresIn: string;
  created: boolean;
  group: { id: string; release: string } | null;
}

export const handoff = (input: HandoffInput) =>
  labCall<HandoffResult>('/tenants/lms', {
    lmsUserId: input.lmsUserId,
    role: input.role,
    displayName: input.displayName.slice(0, 120) || 'LMS user',
    courseId: input.courseId,
    groupId: input.groupId,
    ...(input.release ? { release: input.release } : {}),
  });

/** Effective verdict of a report: the teacher's override wins. */
export const effectiveVerdict = (r: { verdict: string; teacherVerdict: string | null }) => r.teacherVerdict || r.verdict;
export const effectiveBugId = (r: { bugId: string | null; teacherBugId: string | null; teacherVerdict: string | null }) =>
  r.teacherVerdict ? r.teacherBugId || r.bugId : r.bugId;
