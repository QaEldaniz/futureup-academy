import { PrismaClient, Prisma } from '@prisma/client';
import { FastifyRequest } from 'fastify';
import { logServerEvent } from './events.js';

/** Audit events that are also written to the user activity journal (ActivityEvent). */
const JOURNAL_EVENTS: Record<string, string> = { LOGIN_SUCCESS: 'login', LOGOUT: 'logout' };

/**
 * Client of the request for the audit trail: the mobile app sends X-Client: mobile and X-App-Version.
 * (The user agent is stored in its own column.)
 */
export function clientAuditMeta(request: FastifyRequest): Record<string, unknown> | undefined {
  if (String(request.headers['x-client'] || '').trim().toLowerCase() !== 'mobile') return undefined;
  const v = String(request.headers['x-app-version'] || '').trim();
  return { client: 'mobile', appVersion: /^[\w.+-]{1,32}$/.test(v) ? v : null };
}

export async function auditLog(
  prisma: PrismaClient,
  request: FastifyRequest,
  params: {
    event: string;
    userId?: string;
    userType?: string;
    email?: string;
    metadata?: Record<string, unknown>;
  }
) {
  const journalType = JOURNAL_EVENTS[params.event];
  if (journalType && params.userId && params.userType) {
    logServerEvent(prisma, request, { type: journalType }, { id: params.userId, type: params.userType });
  }
  const client = clientAuditMeta(request);
  try {
    await prisma.auditLog.create({
      data: {
        event: params.event,
        userId: params.userId,
        userType: params.userType,
        email: params.email,
        metadata: params.metadata || client
          ? ({ ...(params.metadata || {}), ...(client || {}) } as Prisma.InputJsonValue)
          : undefined,
        ip: request.ip,
        userAgent: request.headers['user-agent'] || null,
      },
    });
  } catch (err) {
    // Fire and forget — never let audit failure break the request
    console.error('[AUDIT ERROR]', err);
  }
}
