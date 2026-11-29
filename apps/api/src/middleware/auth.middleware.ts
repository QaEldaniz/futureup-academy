import { FastifyRequest, FastifyReply } from 'fastify';
import { syncTestStudentEnrollments } from '../utils/lesson-access.js';

// ==========================================
// FORCED PASSWORD CHANGE (temporary admin-issued password)
// ==========================================
// While the account's `mustChangePassword` flag is set, every authenticated endpoint answers
// 403 { code: 'PASSWORD_CHANGE_REQUIRED' } — except the few the user needs to change the password.
// The flag is read from the database (never trusted from the JWT) and cached for the request.

export const PASSWORD_CHANGE_REQUIRED = 'PASSWORD_CHANGE_REQUIRED';
export const READ_ONLY_ROLE = 'READ_ONLY_ROLE';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const PASSWORD_CHANGE_EXEMPT = new Set([
  '/api/auth/change-password',
  '/api/auth/me',
  '/api/auth/logout',
  '/api/auth/refresh',
  // Deleting the account must not require choosing a new password first
  '/api/student/account/delete-request',
]);

const mustChangeCache = new WeakMap<FastifyRequest, boolean>();
/** Student.isTest of the request's student, read together with mustChangePassword. */
const isTestCache = new WeakMap<FastifyRequest, boolean>();

export async function mustChangePasswordFor(request: FastifyRequest): Promise<boolean> {
  const cached = mustChangeCache.get(request);
  if (cached !== undefined) return cached;
  const { id, type } = request.user;
  const prisma = request.server.prisma;
  const select = { mustChangePassword: true } as const;
  let row: { mustChangePassword: boolean } | null = null;
  if (type === 'student') {
    const st = await prisma.student.findUnique({ where: { id }, select: { mustChangePassword: true, isTest: true } });
    isTestCache.set(request, !!st?.isTest);
    row = st;
  }
  else if (type === 'teacher') row = await prisma.teacher.findUnique({ where: { id }, select });
  else if (type === 'parent') row = await prisma.parent.findUnique({ where: { id }, select });
  else if (type === 'admin') row = await prisma.user.findUnique({ where: { id }, select });
  const must = !!row?.mustChangePassword;
  mustChangeCache.set(request, must);
  return must;
}

/** Returns true (and sends 403) when the request must be blocked until the password is changed. */
async function blockedByPasswordChange(request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
  // Read-only "view as student": the viewer is not the student, the student's temporary password
  // must not block the view (and every write is refused anyway).
  if (request.user?.viewAs && (request as any).viewAsMode) return false;
  const path = request.url.split('?')[0];
  if (PASSWORD_CHANGE_EXEMPT.has(path)) return false;
  if (!(await mustChangePasswordFor(request))) return false;
  reply.status(403).send({
    success: false,
    code: PASSWORD_CHANGE_REQUIRED,
    message: 'Password change required',
  });
  return true;
}

// ==========================================
// CEO — read-only everywhere
// ==========================================
// The CEO admin role only reads (simplified dashboard /admin/ceo). Every state-changing request of a CEO
// that passes adminAuth / anyAuth is refused with 403 READ_ONLY_ROLE, except the account's own session
// endpoints and the time-on-site / activity journal. The role is re-read from the database for writes.
// (adminWriteAuth, superAdminAuth and adminOrTeacherAuth already refuse every role but ADMIN / SUPER_ADMIN.)

export const CEO_ROLE = 'CEO';
/** Admin roles without any write access. */
export const READ_ONLY_ADMIN_ROLES = new Set(['EDITOR', CEO_ROLE]);
const CEO_WRITE_EXEMPT = ['/api/auth/', '/api/activity/', '/api/student/activity/', '/api/notifications'];

async function blockedCeoWrite(request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
  if (request.user?.type !== 'admin' || SAFE_METHODS.has(request.method)) return false;
  const path = request.url.split('?')[0];
  if (CEO_WRITE_EXEMPT.some((p) => path.startsWith(p))) return false;
  const user = await request.server.prisma.user.findUnique({
    where: { id: request.user.id },
    select: { role: true },
  });
  if (user?.role !== CEO_ROLE) return false;
  reply.status(403).send({ success: false, code: READ_ONLY_ROLE, message: 'Read-only role (CEO)' });
  return true;
}

export async function adminAuth(request: FastifyRequest, reply: FastifyReply) {
  try {
    await request.jwtVerify();
    if (request.user.type !== 'admin') {
      return reply.status(403).send({ success: false, message: 'Admin access required' });
    }
  } catch (err) {
    return reply.status(401).send({ success: false, message: 'Unauthorized' });
  }
  if (await blockedByPasswordChange(request, reply)) return reply;
  if (await blockedCeoWrite(request, reply)) return reply;
}

export async function teacherAuth(request: FastifyRequest, reply: FastifyReply) {
  try {
    await request.jwtVerify();
    if (request.user.type !== 'teacher') {
      return reply.status(403).send({ success: false, message: 'Teacher access required' });
    }
  } catch (err) {
    return reply.status(401).send({ success: false, message: 'Unauthorized' });
  }
  if (await blockedByPasswordChange(request, reply)) return reply;
}

export async function studentAuth(request: FastifyRequest, reply: FastifyReply) {
  try {
    await request.jwtVerify();
    if (request.user.type !== 'student') {
      return reply.status(403).send({ success: false, message: 'Student access required' });
    }
  } catch (err) {
    return reply.status(401).send({ success: false, message: 'Unauthorized' });
  }
  if (await blockedByPasswordChange(request, reply)) return reply;
  // Test account (Student.isTest): keep it enrolled in every course (new courses appear automatically)
  if (!isTestCache.has(request)) await mustChangePasswordFor(request);
  if (isTestCache.get(request)) {
    try {
      await syncTestStudentEnrollments(request.server.prisma, request.user.id);
    } catch (err) {
      request.log.warn({ err }, 'test student enrollment sync failed');
    }
  }
}

export async function parentAuth(request: FastifyRequest, reply: FastifyReply) {
  try {
    await request.jwtVerify();
    if (request.user.type !== 'parent') {
      return reply.status(403).send({ success: false, message: 'Parent access required' });
    }
  } catch (err) {
    return reply.status(401).send({ success: false, message: 'Unauthorized' });
  }
  if (await blockedByPasswordChange(request, reply)) return reply;
}

export async function anyAuth(request: FastifyRequest, reply: FastifyReply) {
  try {
    await request.jwtVerify();
  } catch (err) {
    return reply.status(401).send({ success: false, message: 'Unauthorized' });
  }
  if (await blockedByPasswordChange(request, reply)) return reply;
  if (await blockedCeoWrite(request, reply)) return reply;
}
/** Endpoints of the admin panel itself that an EDITOR may still call with adminOrTeacherAuth. */
const EDITOR_WRITE_EXEMPT = ['/api/upload/'];

// Admin or Teacher access. In the teacher LMS an admin works on every course; an EDITOR is read-only
// there (any non-GET answers 403 READ_ONLY_ROLE). The role is re-read from the database for writes.
export async function adminOrTeacherAuth(request: FastifyRequest, reply: FastifyReply) {
  try {
    await request.jwtVerify();
    if (request.user.type !== 'admin' && request.user.type !== 'teacher') {
      return reply.status(403).send({ success: false, message: 'Admin or Teacher access required' });
    }
  } catch (err) {
    return reply.status(401).send({ success: false, message: 'Unauthorized' });
  }
  if (await blockedByPasswordChange(request, reply)) return reply;
  if (request.user.type === 'admin' && !SAFE_METHODS.has(request.method)
    && !EDITOR_WRITE_EXEMPT.some((p) => request.url.startsWith(p))) {
    const user = await request.server.prisma.user.findUnique({
      where: { id: request.user.id },
      select: { role: true, isActive: true },
    });
    if (!user || !user.isActive || (user.role !== 'ADMIN' && user.role !== 'SUPER_ADMIN')) {
      return reply.status(403).send({ success: false, code: READ_ONLY_ROLE, message: `Read-only role (${user?.role || 'EDITOR'})` });
    }
  } else if (await blockedCeoWrite(request, reply)) {
    return reply; // the EDITOR upload exemption does not extend to the CEO
  }
}

// SUPER_ADMIN only. The role is re-read from the database (not trusted from the JWT, which keeps
// the role from login time), so a demoted or deactivated admin loses access immediately.
export async function superAdminAuth(request: FastifyRequest, reply: FastifyReply) {
  try {
    await request.jwtVerify();
  } catch (err) {
    return reply.status(401).send({ success: false, message: 'Unauthorized' });
  }
  if (request.user.type !== 'admin') {
    return reply.status(403).send({ success: false, message: 'Super admin access required' });
  }
  const user = await request.server.prisma.user.findUnique({
    where: { id: request.user.id },
    select: { role: true, isActive: true },
  });
  if (!user || !user.isActive || user.role !== 'SUPER_ADMIN') {
    return reply.status(403).send({ success: false, message: 'Super admin access required' });
  }
  if (await blockedByPasswordChange(request, reply)) return reply;
}

// Admin with write access (ADMIN or SUPER_ADMIN; EDITOR is read-only). The role is re-read from the database.
export async function adminWriteAuth(request: FastifyRequest, reply: FastifyReply) {
  try {
    await request.jwtVerify();
  } catch (err) {
    return reply.status(401).send({ success: false, message: 'Unauthorized' });
  }
  if (request.user.type !== 'admin') {
    return reply.status(403).send({ success: false, message: 'Admin access required' });
  }
  const user = await request.server.prisma.user.findUnique({
    where: { id: request.user.id },
    select: { role: true, isActive: true },
  });
  if (!user || !user.isActive || (user.role !== 'ADMIN' && user.role !== 'SUPER_ADMIN')) {
    return reply.status(403).send({ success: false, message: 'ADMIN or SUPER_ADMIN role required' });
  }
  if (await blockedByPasswordChange(request, reply)) return reply;
}
