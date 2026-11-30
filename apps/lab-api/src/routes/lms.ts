import { randomInt } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { matchReport, reportQuality } from '@futureup/lab-bugs';
import { Prisma, type Tenant } from '../db.js';
import { parseOverrides, SUPPORTED_RELEASES } from '../lib/bugs.js';
import { tenantDto } from '../lib/dto.js';
import { ApiError } from '../lib/errors.js';
import { verifyLmsRequest } from '../lib/lms-auth.js';
import { environmentFor, type TenantTokenPayload } from '../lib/tenant.js';
import { seedTenant } from '../seed/seed.js';

/**
 * Server-to-server endpoints for the LMS (apps/api). Every request is HMAC-signed (lib/lms-auth.ts),
 * so they are hidden from Swagger and opt out of tenant resolution and of the M15 request log
 * (the log is per tenant and must not collect the students' reports).
 *
 *  POST /tenants/lms     — SSO hand-off: idempotent tenant per (LMS course, LMS user) + short-lived tenant token
 *  POST /groups/release  — teacher switches the release of the whole LMS group
 *  POST /reports/match   — checks a student's bug report against the bugs active in their tenant
 */

const ID = { type: 'string', minLength: 1, maxLength: 64, pattern: '^[A-Za-z0-9_-]+$' } as const;
const SIGNED = {
  ts: { type: 'integer', description: 'Unix time, seconds' },
  nonce: { type: 'string', minLength: 16, maxLength: 128 },
} as const;
const RELEASE = { type: 'string', enum: [...SUPPORTED_RELEASES] } as const;
const TEXT = (max: number) => ({ type: 'string', maxLength: max }) as const;

export const lmsExternalId = (courseId: string, lmsUserId: string) => `lms:${courseId}:${lmsUserId}`;

interface HandoffBody {
  lmsUserId: string;
  role: 'student' | 'teacher';
  displayName: string;
  groupId?: string | null;
  courseId: string;
  release?: string;
  ts: number;
  nonce: string;
}

interface ReportBody {
  lmsUserId: string;
  courseId: string;
  groupId?: string | null;
  report: {
    title: string;
    steps: string;
    expected: string;
    actual: string;
    environment?: string | null;
    build?: string | null;
    severity?: string | null;
    priority?: string | null;
    attachments?: string[] | null;
    module?: string | null;
  };
  alreadyFoundIds?: string[];
  ts: number;
  nonce: string;
}

export async function lmsRoutes(app: FastifyInstance) {
  // Raw body for the HMAC: this plugin scope (and only it) parses JSON itself and keeps the string.
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
    request.rawBody = body as string;
    try {
      done(null, JSON.parse(body as string));
    } catch {
      done(new ApiError(400, 'INVALID_BODY', 'Body is not valid JSON'), undefined);
    }
  });

  const routeConfig = {
    tenant: false,
    log: false,
    rateLimit: { max: app.labConfig.lmsRateLimitMax, timeWindow: '1 minute' },
  };
  // Signature, timestamp and nonce are checked before the handler (after the body is parsed).
  const preHandler = async (request: Parameters<typeof verifyLmsRequest>[1]) => verifyLmsRequest(app, request);

  /** Upserts the LMS group; returns its current release. */
  async function ensureGroup(groupId: string) {
    return app.prisma.labGroup.upsert({ where: { id: groupId }, update: {}, create: { id: groupId } });
  }

  async function setGroupRelease(groupId: string, release: string) {
    const [group, moved] = await app.prisma.$transaction([
      app.prisma.labGroup.upsert({ where: { id: groupId }, update: { release }, create: { id: groupId, release } }),
      app.prisma.tenant.updateMany({ where: { groupId, release: { not: release } }, data: { release } }),
    ]);
    return { group, moved: moved.count };
  }

  app.post<{ Body: HandoffBody }>('/tenants/lms', {
    config: routeConfig,
    preHandler,
    schema: {
      hide: true,
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['lmsUserId', 'role', 'displayName', 'courseId', 'ts', 'nonce'],
        properties: {
          lmsUserId: ID,
          role: { type: 'string', enum: ['student', 'teacher'] },
          displayName: { type: 'string', minLength: 1, maxLength: 120 },
          groupId: { ...ID, nullable: true },
          courseId: ID,
          release: RELEASE,
          ...SIGNED,
        },
      },
    },
    handler: async (request) => {
      const b = request.body;
      let release = '1.0';
      if (b.groupId) {
        // Only the teacher may move the group to another release; a student's `release` is ignored.
        release = b.role === 'teacher' && b.release ? (await setGroupRelease(b.groupId, b.release)).group.release : (await ensureGroup(b.groupId)).release;
      } else if (b.role === 'teacher' && b.release) {
        release = b.release;
      }

      const externalId = lmsExternalId(b.courseId, b.lmsUserId);
      const name = `${b.displayName} (LMS)`.slice(0, 80);
      let created = false;
      let tenant: Tenant | null = await app.prisma.tenant.findUnique({ where: { externalId } });
      if (tenant) {
        // A teacher without a group keeps the release of their own sandbox unless they asked for another one.
        const nextRelease = b.groupId || b.release ? release : tenant.release;
        if (tenant.name !== name || tenant.groupId !== (b.groupId ?? null) || tenant.release !== nextRelease || tenant.lmsRole !== b.role) {
          tenant = await app.prisma.tenant.update({
            where: { id: tenant.id },
            data: { name, groupId: b.groupId ?? null, release: nextRelease, lmsRole: b.role },
          });
        }
      } else {
        try {
          tenant = await app.prisma.tenant.create({
            data: {
              name,
              kind: 'lms',
              externalId,
              groupId: b.groupId ?? null,
              lmsRole: b.role,
              release,
              environment: 'stage',
              seed: randomInt(1, 2_147_483_647),
            },
          });
          created = true;
        } catch (err) {
          // Two hand-offs of the same user at once: the other request created it.
          if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
          tenant = await app.prisma.tenant.findUniqueOrThrow({ where: { externalId } });
        }
        if (created) {
          const seeded = await seedTenant(app.prisma, tenant.id, tenant.seed);
          request.log.info({ tenantId: tenant.id, ms: seeded.ms }, 'lms tenant seeded');
          tenant = await app.prisma.tenant.findUniqueOrThrow({ where: { id: tenant.id } });
        }
      }

      const payload: TenantTokenPayload = { typ: 'tenant', tid: tenant.id };
      const tenantToken = app.jwt.sign(payload, { expiresIn: app.labConfig.lmsTokenTtl });
      return {
        tenant: tenantDto(tenant, environmentFor(app, request, tenant)),
        tenantToken,
        expiresIn: app.labConfig.lmsTokenTtl,
        created,
        group: b.groupId ? { id: b.groupId, release } : null,
      };
    },
  });

  app.post<{ Body: { groupId: string; release: string; ts: number; nonce: string } }>('/groups/release', {
    config: routeConfig,
    preHandler,
    schema: {
      hide: true,
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['groupId', 'release', 'ts', 'nonce'],
        properties: { groupId: ID, release: RELEASE, ...SIGNED },
      },
    },
    handler: async (request) => {
      const { group, moved } = await setGroupRelease(request.body.groupId, request.body.release);
      return { groupId: group.id, release: group.release, tenantsMoved: moved };
    },
  });

  app.post<{ Body: ReportBody }>('/reports/match', {
    config: routeConfig,
    preHandler,
    schema: {
      hide: true,
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['lmsUserId', 'courseId', 'report', 'ts', 'nonce'],
        properties: {
          lmsUserId: ID,
          courseId: ID,
          groupId: { ...ID, nullable: true },
          report: {
            type: 'object',
            additionalProperties: false,
            required: ['title', 'steps', 'expected', 'actual'],
            properties: {
              title: { type: 'string', minLength: 1, maxLength: 300 },
              steps: { type: 'string', minLength: 1, maxLength: 5000 },
              expected: { type: 'string', minLength: 1, maxLength: 3000 },
              actual: { type: 'string', minLength: 1, maxLength: 3000 },
              environment: { ...TEXT(300), nullable: true },
              build: { ...TEXT(60), nullable: true },
              severity: { ...TEXT(40), nullable: true },
              priority: { ...TEXT(40), nullable: true },
              attachments: { type: 'array', nullable: true, maxItems: 10, items: TEXT(1000) },
              module: { ...TEXT(60), nullable: true },
            },
          },
          alreadyFoundIds: { type: 'array', maxItems: 500, items: { type: 'string', maxLength: 40 } },
          ...SIGNED,
        },
      },
    },
    handler: async (request) => {
      const b = request.body;
      const tenant = await app.prisma.tenant.findUnique({ where: { externalId: lmsExternalId(b.courseId, b.lmsUserId) } });
      // The release the student works on: their sandbox, else their group (never opened the stand yet), else 1.0.
      const group = !tenant && b.groupId ? await app.prisma.labGroup.findUnique({ where: { id: b.groupId } }) : null;
      const release = tenant?.release ?? group?.release ?? '1.0';
      // Stage = the superset (prod keeps only a subset of the same bugs), so a bug found on either is active here.
      const activeIds = app.bugs.activeFor({ release, environment: 'stage', overrides: parseOverrides(tenant?.bugOverrides) });
      const match = matchReport(
        { title: b.report.title, steps: b.report.steps, expected: b.report.expected, actual: b.report.actual, module: b.report.module ?? null },
        app.bugs.catalog,
        { activeIds, alreadyFoundIds: b.alreadyFoundIds ?? [] },
      );
      const quality = reportQuality(b.report);
      return {
        verdict: match.verdict,
        bugId: match.bugId ?? null,
        score: match.score,
        reasons: match.reasons,
        candidates: match.candidates,
        quality,
        release,
        tenantId: tenant?.id ?? null,
      };
    },
  });
}
