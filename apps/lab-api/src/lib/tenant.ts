import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Environment } from '@futureup/lab-bugs';
import type { Tenant } from '../db.js';
import { ApiError, unauthorized } from './errors.js';

/** JWT payloads issued by the stand. */
export type TenantTokenPayload = { typ: 'tenant'; tid: string };
export type BuyerTokenPayload = { typ: 'buyer'; tid: string; sub: string };
export type LabTokenPayload = TenantTokenPayload | BuyerTokenPayload;

export interface ResolvedTenant {
  tenant: Tenant;
  /** Environment for THIS request: host mapping (lab.futureup.az → prod) wins over the tenant setting. */
  environment: Environment;
  /** Buyer id when the request carries a valid buyer token of this tenant. */
  buyerId: string | null;
  /** "Now" for business rules: the real time, or X-Test-Now on stage (SRS §4). */
  now: Date;
}

export const TENANT_HEADER = 'x-lab-tenant';

/**
 * How a request is bound to a tenant (the single place to extend for LMS SSO):
 *
 * 1. `Authorization: Bearer <buyer JWT>` — issued by /auth/login, carries `tid`;
 * 2. `X-Lab-Tenant: <tenant token>` — issued by POST /tenants/dev today, and by the LMS
 *    ("Открыть стенд" → signed token for the student's tenant) later;
 * 3. if both are present they must point to the same tenant.
 *
 * LMS SSO plan: the LMS signs `{ typ: 'tenant', tid }` with LAB_JWT_SECRET (or an asymmetric key —
 * add a verifier here) and redirects to lab-web with it; nothing else in the API changes.
 */
export async function resolveTenant(app: FastifyInstance, request: FastifyRequest): Promise<ResolvedTenant> {
  let tenantId: string | null = null;
  let buyerId: string | null = null;

  const auth = request.headers.authorization;
  if (auth) {
    const m = /^Bearer\s+(.+)$/i.exec(auth);
    if (!m) throw unauthorized('Authorization header must be "Bearer <token>"');
    const payload = verify(app, m[1]);
    if (payload.typ !== 'buyer') throw unauthorized('Authorization must carry a buyer token (use X-Lab-Tenant for the tenant token)');
    tenantId = payload.tid;
    buyerId = payload.sub;
  }

  const header = request.headers[TENANT_HEADER];
  const tenantToken = Array.isArray(header) ? header[0] : header;
  if (tenantToken) {
    const payload = verify(app, tenantToken);
    if (payload.typ !== 'tenant') throw unauthorized('X-Lab-Tenant must carry a tenant token');
    if (tenantId && tenantId !== payload.tid) {
      throw new ApiError(403, 'TENANT_MISMATCH', 'Buyer token and X-Lab-Tenant belong to different tenants');
    }
    tenantId = payload.tid;
  }

  if (!tenantId) throw new ApiError(401, 'TENANT_REQUIRED', 'Send the X-Lab-Tenant header (tenant token) or a buyer token');

  const tenant = await app.prisma.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant) throw new ApiError(401, 'TENANT_NOT_FOUND', 'Tenant of this token no longer exists');

  return { tenant, environment: environmentFor(app, request, tenant), buyerId, now: new Date() };
}

function verify(app: FastifyInstance, token: string): LabTokenPayload {
  try {
    return app.jwt.verify<LabTokenPayload>(token);
  } catch {
    throw unauthorized('Invalid or expired token');
  }
}

export function environmentFor(app: FastifyInstance, request: FastifyRequest, tenant: Pick<Tenant, 'environment'>): Environment {
  const fwd = request.headers['x-forwarded-host'];
  const rawHost = (Array.isArray(fwd) ? fwd[0] : fwd) || request.headers.host || '';
  const host = rawHost.split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
  return app.labConfig.envByHost.get(host) ?? (tenant.environment as Environment);
}
