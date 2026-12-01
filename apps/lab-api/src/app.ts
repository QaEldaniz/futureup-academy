import { randomBytes } from 'node:crypto';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { createBugContext, currentBugContext, runWithBugs, setActiveBugs } from '@futureup/lab-bugs';
import { loadConfig, type LabConfig } from './config.js';
import { createPrisma, Prisma, type PrismaClient } from './db.js';
import { createBugEngine, parseOverrides, type BugEngine } from './lib/bugs.js';
import { ApiError } from './lib/errors.js';
import { langOf } from './lib/i18n.js';
import { LEVELS, logEvent, type LogLevel } from './lib/log.js';
import { redactBody } from './lib/redact.js';
import { resolveTenant, type ResolvedTenant } from './lib/tenant.js';
import { expireUnpaid } from './services/orders.js';
import { registerSchemas } from './schemas.js';
import { authRoutes, meRoute } from './routes/auth.js';
import { adminRoutes, supportRoutes } from './routes/staff.js';
import { catalogRoutes } from './routes/catalog.js';
import { cartRoutes } from './routes/cart.js';
import { deliveryRoutes } from './routes/delivery.js';
import { orderRoutes } from './routes/orders.js';
import { tenantRoutes } from './routes/tenants.js';
import { logRoutes } from './routes/logs.js';
import { lmsRoutes } from './routes/lms.js';
import { sqlRoutes } from './routes/sql.js';
import { SqlConsole } from './lib/sql-console.js';

declare module 'fastify' {
  interface FastifyInstance {
    prisma: PrismaClient;
    labConfig: LabConfig;
    bugs: BugEngine;
    /** Read-only SQL console (null when LAB_SQL_DATABASE_URL is not set). */
    sqlConsole: SqlConsole | null;
  }
  interface FastifyRequest {
    lab?: ResolvedTenant;
    /** Error code of the response (filled by the error handler, written to the request log). */
    labErrorCode?: string;
    /** Application log event of the request (M15 «Логи»: level + message). */
    labLog?: { level: LogLevel; message: string };
  }
  interface FastifyContextConfig {
    /** false → the route works without a tenant (health, docs, POST /tenants/dev). Default true. */
    tenant?: boolean;
    /** true → a buyer token is required. */
    auth?: boolean;
    /** Staff routes: the token must belong to a user with this role (else 403). */
    role?: 'seller_admin' | 'support';
    /** false → do not write this request to the request log. */
    log?: boolean;
  }
}

export const API_PREFIX = '/api/lab';


export interface BuildOptions {
  config?: Partial<LabConfig>;
  prisma?: PrismaClient;
  logger?: boolean;
}

/** Request ids look like req_3f9a1c2b7d4e5f60 — short enough to dictate in class. */
export function newRequestId() {
  return `req_${randomBytes(8).toString('hex')}`;
}

export async function buildApp(opts: BuildOptions = {}): Promise<FastifyInstance> {
  const config = loadConfig(process.env, opts.config);
  const app = Fastify({
    logger:
      opts.logger === false
        ? false
        : {
            level: config.logLevel,
            transport: !config.isProduction ? { target: 'pino-pretty', options: { colorize: true } } : undefined,
            redact: ['req.headers.authorization', 'req.headers["x-lab-tenant"]'],
          },
    genReqId: () => newRequestId(),
    requestIdLogLabel: 'requestId',
    trustProxy: config.trustProxy,
    bodyLimit: 256 * 1024,
    ajv: { customOptions: { removeAdditional: false, coerceTypes: 'array', useDefaults: true, allErrors: false } },
  });

  const prisma = opts.prisma ?? createPrisma();
  app.decorate('prisma', prisma);
  app.decorate('labConfig', config);
  app.decorate('bugs', createBugEngine(config.catalogPath));
  app.log.info({ catalog: app.bugs.catalog.source, bugs: app.bugs.catalog.bugs.length }, 'bug catalog loaded');
  if (!opts.prisma) app.addHook('onClose', async () => prisma.$disconnect());
  const sqlConsole = config.sqlDatabaseUrl ? new SqlConsole(config.sqlDatabaseUrl, prisma, { timeoutMs: config.sqlTimeoutMs, rowLimit: config.sqlRowLimit }) : null;
  app.decorate('sqlConsole', sqlConsole);
  if (sqlConsole) app.addHook('onClose', async () => sqlConsole.close());

  registerSchemas(app);

  await app.register(helmet, {
    // JSON API + Swagger UI on the same origin: CSP would only break the docs page.
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-site' },
  });
  await app.register(cors, {
    origin: (origin, cb) => cb(null, !origin || config.corsOrigins.includes(origin)),
    credentials: false,
    exposedHeaders: ['X-Request-Id', 'X-Test-Now-Applied', 'X-Test-Now-Ignored'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Lab-Tenant', 'X-Lab-Admin-Key', 'X-Test-Now', 'Accept-Language'],
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  });
  await app.register(jwt, { secret: config.jwtSecret, sign: { algorithm: 'HS256' }, verify: { algorithms: ['HS256'] } });
  await app.register(rateLimit, {
    max: config.rateLimitMax,
    timeWindow: '1 minute',
    // One sandbox = one key, so a JMeter run of one student does not throttle the whole group behind one NAT.
    keyGenerator: (req) => {
      const t = req.headers['x-lab-tenant'] ?? req.headers.authorization;
      return typeof t === 'string' ? `t:${t.slice(-24)}` : `ip:${req.ip}`;
    },
    errorResponseBuilder: (_req, ctx) => new ApiError(ctx.statusCode, 'RATE_LIMITED', `Too many requests, retry in ${ctx.after}`),
  });

  await app.register(swagger, {
    openapi: {
      openapi: '3.0.3',
      info: {
        title: 'FutureMart API',
        version: '1.0.0',
        description: [
          'Учебный стенд FutureUp — данные вымышленные. Training marketplace for the FutureUp QA course.',
          '',
          '**How to start:** `POST /api/lab/tenants/dev` → copy `tenantToken` → send it as header `X-Lab-Tenant`.',
          'Then `POST /api/lab/auth/register` → use `token` as `Authorization: Bearer <token>`.',
          '',
          'Every response has an `X-Request-Id` header. Errors: `{ "error": { "code", "message", "field", "fields", "requestId" }, "requestId" }`.',
          'Money is a string with 2 decimals (`"24.90"`). On stage, header `X-Test-Now: 2026-12-01T00:30:00+04:00` makes the request run "at" that time.',
          'Look up any request in `GET /api/lab/logs?requestId=…`.',
        ].join('\n'),
      },
      servers: [{ url: '/', description: 'This stand' }],
      tags: [
        { name: 'Sandbox', description: 'Tenant (your private copy of the shop), reset, settings' },
        { name: 'Auth', description: 'Buyer registration and login' },
        { name: 'Catalog', description: 'Categories, products, search, filters' },
        { name: 'Cart', description: 'Cart lines and promo codes' },
        { name: 'Delivery', description: 'Districts, slots, delivery price' },
        { name: 'Orders', description: 'Checkout, orders, cancel, fulfilment simulation' },
        { name: 'Logs', description: 'M15: request logs by request id' },
        { name: 'SQL', description: 'Read-only SQL console over the data of your sandbox (lessons 2.12–2.15)' },
        { name: 'Seller admin', description: 'Seller-admin: order statuses (ORD-3), prices and seller discounts' },
        { name: 'Support', description: 'Support: cancellations and refunds (ORD-6)' },
      ],
      components: {
        securitySchemes: {
          tenantToken: { type: 'apiKey', in: 'header', name: 'X-Lab-Tenant', description: 'Tenant token from POST /api/lab/tenants/dev (or the LMS)' },
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'Buyer token from /auth/login or /auth/register' },
          adminKey: { type: 'apiKey', in: 'header', name: 'X-Lab-Admin-Key', description: 'Teacher/admin key' },
        },
      },
    },
    refResolver: { buildLocalReference: (json, _baseUri, _fragment, i) => String(json.$id ?? `def-${i}`) },
  });
  await app.register(swaggerUi, { routePrefix: `${API_PREFIX}/docs`, uiConfig: { docExpansion: 'list', deepLinking: true } });

  // ---- Per-request context: request id header + bug flags (AsyncLocalStorage) ----
  app.addHook('onRequest', (request, reply, done) => {
    reply.header('X-Request-Id', request.id);
    // callback-style hook: everything after done() (preHandler, handler, onSend) runs inside this context
    runWithBugs(createBugContext([], app.bugs.knownIds), done);
  });

  // ---- Tenant + buyer resolution (routes opt out with config.tenant = false) ----
  app.addHook('preHandler', async (request, reply) => {
    const cfg = request.routeOptions.config;
    if (!request.url.startsWith(API_PREFIX) || request.url.startsWith(`${API_PREFIX}/docs`) || cfg?.tenant === false) return;
    const lab = await resolveTenant(app, request);
    request.lab = lab;
    // SRS §4 «Тестовое время»: X-Test-Now overrides "now" for this request only — on stage; ignored on prod.
    const testNow = request.headers['x-test-now'];
    if (typeof testNow === 'string' && testNow.trim()) {
      const d = new Date(testNow.trim());
      if (Number.isNaN(d.getTime())) {
        throw new ApiError(400, 'INVALID_TEST_NOW', 'X-Test-Now must be an ISO 8601 date-time, e.g. 2026-12-01T00:30:00+04:00', 'X-Test-Now');
      }
      if (lab.environment === 'stage') {
        lab.now = d;
        reply.header('X-Test-Now-Applied', d.toISOString());
      } else {
        reply.header('X-Test-Now-Ignored', 'prod');
      }
    }
    setActiveBugs(
      app.bugs.activeFor({ release: lab.tenant.release, environment: lab.environment, overrides: parseOverrides(lab.tenant.bugOverrides) }),
    );
    if (cfg?.auth) {
      if (!lab.buyerId) throw new ApiError(401, 'UNAUTHORIZED', 'Buyer token required: Authorization: Bearer <token>');
      const user = await app.prisma.user.findFirst({ where: { id: lab.buyerId, tenantId: lab.tenant.id }, select: { role: true } });
      if (!user) throw new ApiError(401, 'SESSION_EXPIRED', 'Buyer no longer exists (sandbox was reset?) — log in again');
      if (cfg.role && user.role !== cfg.role) throw new ApiError(403, 'FORBIDDEN', `This action needs the ${cfg.role} role`);
    }
    // ORD-8: unpaid orders older than 15 minutes are cancelled ("cron", run lazily on the tenant's requests).
    await expireUnpaid(app.prisma, lab.tenant.id, lab.now);
  });

  // ---- M15 request log: written before the response leaves, so the id is searchable immediately ----
  app.addHook('onSend', async (request, reply, payload) => {
    if (!config.requestLogs) return payload;
    const url = request.url.split('?')[0];
    if (!url.startsWith(API_PREFIX) || url.startsWith(`${API_PREFIX}/docs`) || request.routeOptions.config?.log === false) return payload;
    const tenantId = request.lab?.tenant.id ?? null;
    // LOG-6: 5xx → ERROR, 4xx → WARN, otherwise INFO; an application event may raise the level.
    const byStatus: LogLevel = reply.statusCode >= 500 ? 'ERROR' : reply.statusCode >= 400 ? 'WARN' : 'INFO';
    const event = request.labLog;
    const level = event && LEVELS.indexOf(event.level) > LEVELS.indexOf(byStatus) ? event.level : byStatus;
    try {
      await app.prisma.requestLog.create({
        data: {
          requestId: request.id,
          tenantId,
          userId: request.lab?.buyerId ?? null,
          method: request.method,
          path: request.url.slice(0, 500),
          status: reply.statusCode,
          ms: Math.round(reply.elapsedTime),
          errorCode: request.labErrorCode ?? null,
          level,
          message: event?.message?.slice(0, 2000) ?? null,
          bodySnippet: redactBody(request.body),
        },
      });
    } catch (err) {
      request.log.warn({ err }, 'request log write failed');
    }
    const hits = currentBugContext()?.hits;
    if (hits?.size) request.log.debug({ bugs: [...hits] }, 'bug hooks fired');
    return payload;
  });

  app.setErrorHandler((err: FastifyError | ApiError | Error, request, reply) => {
    const { status, code, message, field, fields } = toErrorBody(err, request);
    if (status >= 500) {
      request.log.error({ err }, 'unhandled error');
      logEvent(request, 'ERROR', `${err.message}\n${(err.stack ?? '').split('\n').slice(1, 6).join('\n')}`);
    }
    request.labErrorCode = code;
    // Shape: task contract { error: { code, message, field? }, requestId } plus SRS API-4 extras
    // (error.fields { field: message } and error.requestId), so both readers work.
    const error: Record<string, unknown> = { code, message };
    if (field) {
      error.field = field;
      error.fields = fields ?? { [field]: message };
    }
    error.requestId = request.id;
    reply.status(status).send({ error, requestId: request.id });
  });

  app.setNotFoundHandler((request, reply) => {
    request.labErrorCode = 'ROUTE_NOT_FOUND';
    reply.status(404).send({
      error: { code: 'ROUTE_NOT_FOUND', message: `Route ${request.method} ${request.url.split('?')[0]} not found`, requestId: request.id },
      requestId: request.id,
    });
  });

  app.get(`${API_PREFIX}/health`, {
    config: { tenant: false, log: false },
    schema: {
      tags: ['Sandbox'],
      summary: 'Health check',
      response: { 200: { type: 'object', properties: { status: { type: 'string' }, catalogBugs: { type: 'integer' } } } },
    },
    handler: async () => {
      await app.prisma.$queryRaw`SELECT 1`;
      return { status: 'ok', catalogBugs: app.bugs.catalog.bugs.length };
    },
  });

  await app.register(tenantRoutes, { prefix: API_PREFIX });
  await app.register(lmsRoutes, { prefix: API_PREFIX });
  await app.register(authRoutes, { prefix: `${API_PREFIX}/auth` });
  app.get(`${API_PREFIX}/me`, meRoute(app));
  await app.register(adminRoutes, { prefix: `${API_PREFIX}/admin` });
  await app.register(supportRoutes, { prefix: `${API_PREFIX}/support` });
  await app.register(catalogRoutes, { prefix: API_PREFIX });
  await app.register(cartRoutes, { prefix: `${API_PREFIX}/cart` });
  await app.register(deliveryRoutes, { prefix: `${API_PREFIX}/delivery` });
  await app.register(orderRoutes, { prefix: `${API_PREFIX}/orders` });
  await app.register(logRoutes, { prefix: `${API_PREFIX}/logs` });
  await app.register(sqlRoutes, { prefix: API_PREFIX });

  return app;
}

function toErrorBody(
  err: FastifyError | ApiError | Error,
  request: FastifyRequest,
): { status: number; code: string; message: string; field?: string; fields?: Record<string, string> } {
  if (err instanceof ApiError) {
    // API-4: MSG texts in the language of Accept-Language (or ?lang).
    const lang = langOf(request.query, request.headers['accept-language']);
    return { status: err.statusCode, code: err.code, message: err.localizedMessage(lang), field: err.field, fields: err.localizedFields(lang) };
  }
  const fe = err as FastifyError;
  if (fe.validation && fe.validation.length) {
    const v = fe.validation[0];
    const missing = (v.params as { missingProperty?: string } | undefined)?.missingProperty;
    const path = (v.instancePath || '').replace(/^\//, '').replace(/\//g, '.');
    const field = missing ? (path ? `${path}.${missing}` : missing) : path || undefined;
    const where = fe.validationContext && fe.validationContext !== 'body' ? `${fe.validationContext} ` : '';
    return { status: 400, code: 'VALIDATION_ERROR', message: `${where}${field ?? ''} ${v.message ?? 'is invalid'}`.trim(), field };
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
    return { status: 409, code: 'CONFLICT', message: 'Resource already exists' };
  }
  if (fe.statusCode === 429) return { status: 429, code: 'RATE_LIMITED', message: fe.message };
  if (fe.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') return { status: 415, code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Use Content-Type: application/json' };
  if (fe.code?.startsWith('FST_ERR_CTP') || fe.code === 'FST_ERR_CTP_EMPTY_JSON_BODY') {
    return { status: 400, code: 'INVALID_BODY', message: fe.message };
  }
  if (fe.statusCode && fe.statusCode >= 400 && fe.statusCode < 500) {
    return { status: fe.statusCode, code: fe.code || 'BAD_REQUEST', message: fe.message };
  }
  return { status: 500, code: 'INTERNAL_ERROR', message: 'Internal server error' };
}
