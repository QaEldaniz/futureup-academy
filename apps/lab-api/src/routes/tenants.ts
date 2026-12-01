import { randomInt, timingSafeEqual } from 'node:crypto';
import { currentBugContext } from '@futureup/lab-bugs';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { SUPPORTED_RELEASES } from '../lib/bugs.js';
import { tenantDto } from '../lib/dto.js';
import { ApiError, forbidden } from '../lib/errors.js';
import { environmentFor, type TenantTokenPayload } from '../lib/tenant.js';
import { TEST_ACCOUNTS } from '../seed/data.js';
import { seedTenant } from '../seed/seed.js';
import { errors, TENANT_SECURITY } from '../schemas.js';

/** Tenant tokens live long: a semester. LMS-issued tokens may be shorter. */
const TENANT_TOKEN_TTL = '180d';

function assertAdmin(app: FastifyInstance, request: FastifyRequest) {
  const key = app.labConfig.adminKey;
  if (!key) {
    if (app.labConfig.isProduction) throw forbidden('ADMIN_ONLY', 'Only the teacher can change sandbox settings');
    return;
  }
  const sent = request.headers['x-lab-admin-key'];
  const a = Buffer.from(typeof sent === 'string' ? sent : '');
  const b = Buffer.from(key);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw forbidden('ADMIN_ONLY', 'Only the teacher can change sandbox settings');
}

export async function tenantRoutes(app: FastifyInstance) {
  // SRS §4 «Тестовые аккаунты»: the same fictional logins exist in every sandbox (re-created by every reset).
  // Public on purpose (no tenant needed): the LMS lists them in the «Стенд FutureMart» block.
  app.get('/test-accounts', {
    config: { tenant: false, log: false },
    schema: {
      tags: ['Sandbox'],
      summary: 'Test accounts of every sandbox (SRS §4)',
      description: 'Fictional stand-only logins: three buyers, the seller-admin and support. They exist in every sandbox and come back after «Сбросить мои данные».',
      response: {
        200: {
          type: 'object',
          required: ['accounts'],
          properties: {
            accounts: {
              type: 'array',
              items: {
                type: 'object',
                required: ['email', 'password', 'role', 'name'],
                properties: {
                  email: { type: 'string' },
                  password: { type: 'string' },
                  role: { type: 'string', enum: ['buyer', 'seller_admin', 'support'] },
                  name: { type: 'string' },
                  note: { type: 'object', properties: { az: { type: 'string' }, ru: { type: 'string' }, en: { type: 'string' } } },
                },
              },
            },
          },
        },
      },
    },
    handler: async (_request, reply) => {
      reply.header('Cache-Control', 'public, max-age=300');
      return {
        accounts: TEST_ACCOUNTS.map((a) => ({ email: a.email, password: a.password, role: a.role, name: `${a.firstName} ${a.lastName}`, note: a.note })),
      };
    },
  });

  app.post<{ Body: { name?: string; release?: string; environment?: 'stage' | 'prod'; seed?: number } }>('/tenants/dev', {
    config: { tenant: false, rateLimit: { max: app.labConfig.seedRateLimitMax, timeWindow: '1 minute' } },
    schema: {
      tags: ['Sandbox'],
      summary: 'Create a dev sandbox (no LMS)',
      description:
        'Creates a tenant with a freshly seeded shop and returns a tenant token. Available outside production ' +
        '(or when LAB_ALLOW_DEV_TENANTS=true). In class the LMS will issue tenant tokens instead.',
      body: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 80, default: 'Dev sandbox' },
          release: { type: 'string', enum: [...SUPPORTED_RELEASES], default: '1.0' },
          environment: { type: 'string', enum: ['stage', 'prod'], default: 'stage' },
          seed: { type: 'integer', minimum: 1, maximum: 2147483647, description: 'Data generator seed (same seed → same shop)' },
        },
      },
      response: { 201: { $ref: 'TenantCreated#' }, ...errors(400, 403, 429) },
    },
    handler: async (request, reply) => {
      if (!app.labConfig.allowDevTenants) throw forbidden('DEV_TENANTS_DISABLED', 'Dev sandboxes are disabled on this stand; open it from the LMS');
      const body = request.body ?? {};
      const tenant = await app.prisma.tenant.create({
        data: {
          name: body.name ?? 'Dev sandbox',
          kind: 'dev',
          release: body.release ?? '1.0',
          environment: body.environment ?? 'stage',
          seed: body.seed ?? randomInt(1, 2_147_483_647),
        },
      });
      const seeded = await seedTenant(app.prisma, tenant.id, tenant.seed);
      request.log.info({ tenantId: tenant.id, ms: seeded.ms }, 'dev tenant seeded');
      const fresh = await app.prisma.tenant.findUniqueOrThrow({ where: { id: tenant.id } });
      const payload: TenantTokenPayload = { typ: 'tenant', tid: tenant.id };
      const tenantToken = app.jwt.sign(payload, { expiresIn: TENANT_TOKEN_TTL });
      reply.status(201);
      return { tenant: tenantDto(fresh, environmentFor(app, request, fresh)), tenantToken };
    },
  });

  app.get('/tenant', {
    schema: {
      tags: ['Sandbox'],
      summary: 'Current sandbox (release, environment)',
      security: TENANT_SECURITY,
      response: { 200: { $ref: 'Tenant#' }, ...errors(401) },
    },
    handler: async (request) => tenantDto(request.lab!.tenant, request.lab!.environment, currentBugContext()?.active ?? new Set()),
  });

  app.patch<{ Body: { release?: string; environment?: 'stage' | 'prod'; name?: string; bugOverrides?: { enable?: string[]; disable?: string[] } | null } }>(
    '/tenant',
    {
      schema: {
        tags: ['Sandbox'],
        summary: 'Change sandbox settings (teacher)',
        description: 'Switch the release / environment of the sandbox. Requires X-Lab-Admin-Key (in dev — allowed without it).',
        security: [{ tenantToken: [], adminKey: [] }],
        body: {
          type: 'object',
          additionalProperties: false,
          minProperties: 1,
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 80 },
            release: { type: 'string', enum: [...SUPPORTED_RELEASES] },
            environment: { type: 'string', enum: ['stage', 'prod'] },
            bugOverrides: {
              type: 'object',
              nullable: true,
              additionalProperties: false,
              properties: {
                enable: { type: 'array', items: { type: 'string' }, maxItems: 200 },
                disable: { type: 'array', items: { type: 'string' }, maxItems: 200 },
              },
            },
          },
        },
        response: { 200: { $ref: 'Tenant#' }, ...errors(400, 401, 403) },
      },
    },
    async (request) => {
      assertAdmin(app, request);
      const { bugOverrides, ...rest } = request.body;
      const unknown = [...(bugOverrides?.enable ?? []), ...(bugOverrides?.disable ?? [])].filter((id) => !app.bugs.knownIds.has(id));
      if (unknown.length) throw new ApiError(400, 'UNKNOWN_BUG', `Unknown bug id(s): ${unknown.join(', ')}`, 'bugOverrides');
      const tenant = await app.prisma.tenant.update({
        where: { id: request.lab!.tenant.id },
        data: { ...rest, ...(bugOverrides !== undefined ? { bugOverrides: bugOverrides ?? undefined } : {}) },
      });
      return tenantDto(tenant, environmentFor(app, request, tenant));
    },
  );

  app.post('/reset', {
    config: { rateLimit: { max: app.labConfig.seedRateLimitMax, timeWindow: '1 minute' } },
    schema: {
      tags: ['Sandbox'],
      summary: 'Reset my data («Сбросить мои данные»)',
      description: 'Deletes all buyers, carts and orders of the sandbox and re-generates the shop with the same seed. Request logs are kept.',
      security: TENANT_SECURITY,
      response: {
        200: {
          type: 'object',
          required: ['ok', 'ms', 'products'],
          properties: { ok: { type: 'boolean' }, ms: { type: 'integer', description: 'Seed time, ms' }, products: { type: 'integer' } },
        },
        ...errors(401, 429),
      },
    },
    handler: async (request) => {
      const { tenant } = request.lab!;
      const r = await seedTenant(app.prisma, tenant.id, tenant.seed);
      return { ok: true, ms: r.ms, products: r.products };
    },
  });
}
