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
 *  POST /tenants/lms     — SSO hand-off: idempotent tenant per (LMS course, LMS user) + short-lived tenant token;
 *                          with `teamId` — a token for that team sandbox (membership checked here)
 *  POST /groups/release  — teacher switches the release of the whole LMS group (team sandboxes keep their own)
 *  POST /groups/reset    — teacher: «Сбросить данные группы» (every sandbox of the group, teams included)
 *  POST /teams/list | /teams/create | /teams/update | /teams/delete — team sandboxes of a group (teacher)
 *  POST /teams/mine      — teams of a student (the «Моя песочница / Команда» selector)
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
  /** Open the shared sandbox of this team instead of the personal one. */
  teamId?: string | null;
  ts: number;
  nonce: string;
}

interface TeamBody {
  groupId: string;
  teamId?: string;
  name?: string;
  release?: string;
  memberIds?: string[];
  ts: number;
  nonce: string;
}

/** Team sandboxes are named «Команда: <name>» on the stand (the header shows the tenant name). */
const TEAM_PREFIX = 'Команда: ';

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
      // Team sandboxes keep their own release (e.g. one team on 1.0, another on 1.1 for the regression project).
      app.prisma.tenant.updateMany({ where: { groupId, kind: { not: 'team' }, release: { not: release } }, data: { release } }),
    ]);
    return { group, moved: moved.count };
  }

  /** Team sandbox of the group, or 404. */
  async function teamOf(groupId: string, teamId: string) {
    const team = await app.prisma.tenant.findFirst({ where: { id: teamId, kind: 'team', groupId }, include: { teamMembers: { select: { lmsUserId: true } } } });
    if (!team) throw new ApiError(404, 'TEAM_NOT_FOUND', 'Team sandbox not found in this group');
    return team;
  }

  const teamName = (t: Pick<Tenant, 'name'>) => (t.name.startsWith(TEAM_PREFIX) ? t.name.slice(TEAM_PREFIX.length) : t.name);
  const teamDto = (t: Tenant & { teamMembers: Array<{ lmsUserId: string }> }) => ({
    id: t.id,
    name: teamName(t),
    release: t.release,
    memberIds: t.teamMembers.map((m) => m.lmsUserId).sort(),
    createdAt: t.createdAt,
    resetAt: t.resetAt,
  });
  const uniqueIds = (ids: string[] | undefined) => [...new Set(ids ?? [])];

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
          teamId: { ...ID, nullable: true },
          ...SIGNED,
        },
      },
    },
    handler: async (request) => {
      const b = request.body;
      if (b.teamId) {
        // Team sandbox: a member of the team (student) or a teacher of the team's group. Never created here.
        if (!b.groupId) throw new ApiError(403, 'NOT_A_TEAM_MEMBER', 'Not a member of this team');
        const team = await teamOf(b.groupId, b.teamId);
        if (b.role === 'student' && !team.teamMembers.some((m) => m.lmsUserId === b.lmsUserId)) {
          throw new ApiError(403, 'NOT_A_TEAM_MEMBER', 'Not a member of this team');
        }
        const payload: TenantTokenPayload = { typ: 'tenant', tid: team.id };
        return {
          tenant: tenantDto(team, environmentFor(app, request, team)),
          tenantToken: app.jwt.sign(payload, { expiresIn: app.labConfig.lmsTokenTtl }),
          expiresIn: app.labConfig.lmsTokenTtl,
          created: false,
          group: { id: b.groupId, release: (await ensureGroup(b.groupId)).release },
          team: { id: team.id, name: teamName(team), release: team.release },
        };
      }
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

  // «Сбросить данные группы»: re-seeds every sandbox of the group (students, the teacher's, teams). Sequential —
  // seeding is the most expensive operation of the stand; the LMS rate-limits this call per teacher.
  app.post<{ Body: { groupId: string; includeTeams?: boolean; ts: number; nonce: string } }>('/groups/reset', {
    config: routeConfig,
    preHandler,
    schema: {
      hide: true,
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['groupId', 'ts', 'nonce'],
        properties: { groupId: ID, includeTeams: { type: 'boolean', default: true }, ...SIGNED },
      },
    },
    handler: async (request) => {
      const { groupId, includeTeams } = request.body;
      const tenants = await app.prisma.tenant.findMany({
        where: { groupId, ...(includeTeams === false ? { kind: { not: 'team' } } : {}) },
        select: { id: true, seed: true, kind: true },
        orderBy: { createdAt: 'asc' },
        take: app.labConfig.groupResetMax,
      });
      const started = Date.now();
      for (const t of tenants) await seedTenant(app.prisma, t.id, t.seed);
      const ms = Date.now() - started;
      request.log.info({ groupId, tenants: tenants.length, ms }, 'group sandboxes reset');
      return { groupId, tenantsReset: tenants.length, teamsReset: tenants.filter((t) => t.kind === 'team').length, ms };
    },
  });

  // ---- team sandboxes (shared tenant per LMS team, own release) ------------------------------------
  const TEAM_NAME = { type: 'string', minLength: 1, maxLength: 60, pattern: '\\S' } as const;
  const MEMBERS = { type: 'array', maxItems: 50, items: ID } as const;

  app.post<{ Body: TeamBody }>('/teams/list', {
    config: routeConfig,
    preHandler,
    schema: { hide: true, body: { type: 'object', additionalProperties: false, required: ['groupId', 'ts', 'nonce'], properties: { groupId: ID, ...SIGNED } } },
    handler: async (request) => {
      const teams = await app.prisma.tenant.findMany({
        where: { groupId: request.body.groupId, kind: 'team' },
        include: { teamMembers: { select: { lmsUserId: true } } },
        orderBy: { createdAt: 'asc' },
      });
      return { groupId: request.body.groupId, teams: teams.map(teamDto) };
    },
  });

  app.post<{ Body: TeamBody }>('/teams/create', {
    config: routeConfig,
    preHandler,
    schema: {
      hide: true,
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['groupId', 'name', 'release', 'ts', 'nonce'],
        properties: { groupId: ID, name: TEAM_NAME, release: RELEASE, memberIds: MEMBERS, ...SIGNED },
      },
    },
    handler: async (request, reply) => {
      const b = request.body;
      await ensureGroup(b.groupId);
      const count = await app.prisma.tenant.count({ where: { groupId: b.groupId, kind: 'team' } });
      if (count >= app.labConfig.teamsPerGroupMax) {
        throw new ApiError(409, 'TOO_MANY_TEAMS', `A group can have at most ${app.labConfig.teamsPerGroupMax} team sandboxes`);
      }
      const name = `${TEAM_PREFIX}${b.name!.trim()}`.slice(0, 80);
      const exists = await app.prisma.tenant.findFirst({ where: { groupId: b.groupId, kind: 'team', name }, select: { id: true } });
      if (exists) throw new ApiError(409, 'TEAM_EXISTS', 'A team with this name already exists in the group', 'name');
      const team = await app.prisma.tenant.create({
        data: {
          name,
          kind: 'team',
          groupId: b.groupId,
          release: b.release!,
          environment: 'stage',
          seed: randomInt(1, 2_147_483_647),
          teamMembers: { create: uniqueIds(b.memberIds).map((lmsUserId) => ({ lmsUserId })) },
        },
      });
      const seeded = await seedTenant(app.prisma, team.id, team.seed);
      request.log.info({ tenantId: team.id, ms: seeded.ms }, 'team tenant seeded');
      reply.status(201);
      return { team: teamDto(await teamOf(b.groupId, team.id)) };
    },
  });

  app.post<{ Body: TeamBody }>('/teams/update', {
    config: routeConfig,
    preHandler,
    schema: {
      hide: true,
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['groupId', 'teamId', 'ts', 'nonce'],
        properties: { groupId: ID, teamId: ID, name: TEAM_NAME, release: RELEASE, memberIds: MEMBERS, ...SIGNED },
      },
    },
    handler: async (request) => {
      const b = request.body;
      const team = await teamOf(b.groupId, b.teamId!);
      const data: { name?: string; release?: string } = {};
      if (b.name !== undefined) {
        const name = `${TEAM_PREFIX}${b.name.trim()}`.slice(0, 80);
        const clash = await app.prisma.tenant.findFirst({ where: { groupId: b.groupId, kind: 'team', name, id: { not: team.id } }, select: { id: true } });
        if (clash) throw new ApiError(409, 'TEAM_EXISTS', 'A team with this name already exists in the group', 'name');
        data.name = name;
      }
      if (b.release !== undefined) data.release = b.release;
      await app.prisma.$transaction([
        app.prisma.tenant.update({ where: { id: team.id }, data }),
        ...(b.memberIds !== undefined
          ? [
              app.prisma.labTeamMember.deleteMany({ where: { tenantId: team.id } }),
              app.prisma.labTeamMember.createMany({ data: uniqueIds(b.memberIds).map((lmsUserId) => ({ tenantId: team.id, lmsUserId })) }),
            ]
          : []),
      ]);
      return { team: teamDto(await teamOf(b.groupId, team.id)) };
    },
  });

  app.post<{ Body: TeamBody }>('/teams/delete', {
    config: routeConfig,
    preHandler,
    schema: {
      hide: true,
      body: { type: 'object', additionalProperties: false, required: ['groupId', 'teamId', 'ts', 'nonce'], properties: { groupId: ID, teamId: ID, ...SIGNED } },
    },
    handler: async (request) => {
      const team = await teamOf(request.body.groupId, request.body.teamId!);
      // Cascades to every row of the sandbox (orders, buyers, request logs of the team).
      await app.prisma.tenant.delete({ where: { id: team.id } });
      return { ok: true, teamId: team.id };
    },
  });

  app.post<{ Body: { groupId: string; lmsUserId: string; ts: number; nonce: string } }>('/teams/mine', {
    config: routeConfig,
    preHandler,
    schema: {
      hide: true,
      body: { type: 'object', additionalProperties: false, required: ['groupId', 'lmsUserId', 'ts', 'nonce'], properties: { groupId: ID, lmsUserId: ID, ...SIGNED } },
    },
    handler: async (request) => {
      const teams = await app.prisma.tenant.findMany({
        where: { groupId: request.body.groupId, kind: 'team', teamMembers: { some: { lmsUserId: request.body.lmsUserId } } },
        include: { _count: { select: { teamMembers: true } } },
        orderBy: { createdAt: 'asc' },
      });
      // The student gets name, release and size — not the other members' ids.
      return { teams: teams.map((t) => ({ id: t.id, name: teamName(t), release: t.release, members: t._count.teamMembers })) };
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
      const activeIds = new Set(app.bugs.activeFor({ release, environment: 'stage', overrides: parseOverrides(tenant?.bugOverrides) }));
      // A bug found in a team sandbox of the student (e.g. the team on 1.1 while the group is on 1.0) counts too.
      if (b.groupId) {
        const teams = await app.prisma.tenant.findMany({
          where: { groupId: b.groupId, kind: 'team', teamMembers: { some: { lmsUserId: b.lmsUserId } } },
          select: { release: true, bugOverrides: true },
        });
        for (const t of teams) {
          for (const id of app.bugs.activeFor({ release: t.release, environment: 'stage', overrides: parseOverrides(t.bugOverrides) })) activeIds.add(id);
        }
      }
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
