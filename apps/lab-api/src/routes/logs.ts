import type { FastifyInstance } from 'fastify';
import type { Prisma } from '../db.js';
import { notFound } from '../lib/errors.js';
import { isoBaku } from '../lib/time.js';
import { errors, TENANT_SECURITY } from '../schemas.js';

export async function logRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { requestId?: string; status?: number; limit: number } }>('/', {
    config: { log: false },
    schema: {
      tags: ['Logs'],
      summary: 'Request logs of my sandbox (M15)',
      description:
        'Like Kibana for juniors: find a request by the `X-Request-Id` you saw in DevTools/Postman and attach it to the bug report. ' +
        'Only your own sandbox is visible. Bodies are stored with passwords, tokens and card data masked.',
      security: TENANT_SECURITY,
      querystring: {
        type: 'object',
        additionalProperties: false,
        properties: {
          requestId: { type: 'string', pattern: '^req_[0-9a-f]{16}$', description: 'Exact request id' },
          status: { type: 'integer', minimum: 100, maximum: 599, description: 'Only responses with this status' },
          limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
        },
      },
      response: { 200: { type: 'array', items: { $ref: 'LogEntry#' } }, ...errors(400, 401, 404) },
    },
    handler: async (request) => {
      const tenantId = request.lab!.tenant.id;
      const { requestId, status, limit } = request.query;
      const where: Prisma.RequestLogWhereInput = { tenantId, ...(requestId ? { requestId } : {}), ...(status ? { status } : {}) };
      const rows = await app.prisma.requestLog.findMany({ where, orderBy: { createdAt: 'desc' }, take: limit });
      // Another tenant's request id is "not found" — same as a non-existent one.
      if (requestId && !rows.length) throw notFound('Log entry');
      return rows.map((r) => ({
        requestId: r.requestId,
        method: r.method,
        path: r.path,
        status: r.status,
        ms: r.ms,
        level: r.level,
        message: r.message,
        errorCode: r.errorCode,
        body: r.bodySnippet,
        userId: r.userId,
        createdAt: isoBaku(r.createdAt),
      }));
    },
  });
}
