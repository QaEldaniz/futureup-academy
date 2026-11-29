import { FastifyInstance } from 'fastify';
import { studentAuth } from '../middleware/auth.middleware.js';
import { auditLog } from '../utils/audit.js';
import { notify } from '../utils/notify.js';
import { revokeUserSessions } from '../utils/sessions.js';
import { removeUserDevices } from '../utils/devices.js';
import { recordDeleteRequest } from '../utils/account-delete-requests.js';

/**
 * Student account self-service (registered under /api/student).
 *   POST /account/delete-request { reason? } → 202
 * The account is deactivated at once (sessions and push devices removed); the admins get a
 * notification and decide on deletion / anonymisation of the data under the school's rules.
 */

export const MAX_DELETE_REASON = 1000;

export async function studentAccountRoutes(server: FastifyInstance) {
  server.post('/account/delete-request', { preHandler: [studentAuth] }, async (request, reply) => {
    const { id } = request.user;
    const reason = (request.body as { reason?: unknown } | undefined)?.reason;
    if (reason !== undefined && reason !== null && (typeof reason !== 'string' || reason.length > MAX_DELETE_REASON)) {
      return reply.status(400).send({ success: false, code: 'INVALID_REASON', message: `reason must be a string of at most ${MAX_DELETE_REASON} characters` });
    }
    const reasonText = typeof reason === 'string' ? reason.trim() : '';

    const student = await server.prisma.student.findUnique({ where: { id }, select: { id: true, name: true, email: true, isActive: true } });
    if (!student) return reply.status(404).send({ success: false, message: 'Student not found' });

    // The request list of the admins (/admin/mobile); written before the account is deactivated
    await recordDeleteRequest(server.prisma, student, reasonText);

    if (student.isActive) {
      await server.prisma.student.update({ where: { id }, data: { isActive: false } });
    }
    await revokeUserSessions(server.prisma, id, 'student');
    await removeUserDevices(server.prisma, id, 'student');

    await auditLog(server.prisma, request, {
      event: 'ACCOUNT_DELETE_REQUESTED',
      userId: id,
      userType: 'student',
      email: student.email,
      metadata: { reason: reasonText || null, alreadyInactive: !student.isActive },
    });

    if (student.isActive) {
      const admins = await server.prisma.user.findMany({
        where: { isActive: true, role: { in: ['SUPER_ADMIN', 'ADMIN'] } },
        select: { id: true },
      });
      await notify(server.prisma, {
        recipients: admins.map((a) => ({ userId: a.id, userType: 'admin' })),
        type: 'SYSTEM',
        title: 'Account deletion request',
        message: `${student.name} (${student.email}) asked to delete the account. The account is deactivated.${reasonText ? ` Reason: ${reasonText.slice(0, 300)}` : ''}`,
        // the student's card in the admin panel (no e-mail in the URL)
        link: `/admin/students/${student.id}/edit`,
        push: false,
      });
    }

    // Web: the session cookies are useless now
    if (request.cookies.futureup_token) {
      reply.clearCookie('futureup_token', { path: '/' });
      reply.clearCookie('futureup_refresh', { path: '/api/auth' });
      reply.clearCookie('futureup_csrf', { path: '/' });
    }
    return reply.status(202).send({ success: true, message: 'ACCOUNT_DELETE_REQUESTED' });
  });
}
