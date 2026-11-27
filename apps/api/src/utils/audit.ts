import { PrismaClient, Prisma } from '@prisma/client';
import { FastifyRequest } from 'fastify';
import { logServerEvent } from './events.js';

/** Audit events that are also written to the user activity journal (ActivityEvent). */
const JOURNAL_EVENTS: Record<string, string> = { LOGIN_SUCCESS: 'login', LOGOUT: 'logout' };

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
  try {
    await prisma.auditLog.create({
      data: {
        event: params.event,
        userId: params.userId,
        userType: params.userType,
        email: params.email,
        metadata: params.metadata ? (params.metadata as Prisma.InputJsonValue) : undefined,
        ip: request.ip,
        userAgent: request.headers['user-agent'] || null,
      },
    });
  } catch (err) {
    // Fire and forget — never let audit failure break the request
    console.error('[AUDIT ERROR]', err);
  }
}
