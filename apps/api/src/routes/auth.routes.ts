import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import bcrypt from 'bcrypt';
import crypto from 'crypto';
import { adminAuth, teacherAuth, anyAuth } from '../middleware/auth.middleware.js';
import { logServerEvent } from '../utils/events.js';
import { sendEmail, emailVerificationCode, emailPasswordReset } from '../utils/resend.js';
import { auditLog } from '../utils/audit.js';
import { revokeUserSessions, familyOfRefreshToken, revokeFamily } from '../utils/sessions.js';
import { removeDevice } from '../utils/devices.js';
import { createAttemptLimiter } from '../utils/rate-limit.js';

// ==========================================
// CONSTANTS & HELPERS
// ==========================================

const IS_PROD = process.env.NODE_ENV === 'production';
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes

// Access token cookie — short-lived (15 min)
const ACCESS_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: IS_PROD,
  sameSite: IS_PROD ? 'strict' as const : 'lax' as const,
  path: '/',
  // The JWT inside expires after 15 min (the API rejects it and the client refreshes), but the cookie
  // lives as long as the refresh token: the web middleware routes on it, and dropping it after 15 min
  // sent idle users to /login on their next page navigation although their session was still valid.
  maxAge: 7 * 24 * 60 * 60,
};

// Refresh token cookie — long-lived (7 days), scoped to /api/auth
const REFRESH_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: IS_PROD,
  sameSite: IS_PROD ? 'strict' as const : 'lax' as const,
  path: '/api/auth',
  maxAge: 7 * 24 * 60 * 60, // 7 days
};

export const CHANGE_PASSWORD_PATH = '/lms/change-password';
/** Landing page of an admin-panel account: the CEO gets the simplified read-only dashboard. */
const adminHome = (role?: string | null) => (role === 'CEO' ? '/admin/ceo' : '/admin');

/** Password policy for user-chosen passwords: ≥ 8 chars, at least one letter and one digit. Returns an error code or null. */
export function passwordPolicyError(password: unknown): string | null {
  if (typeof password !== 'string' || password.length < 8) return 'PASSWORD_TOO_SHORT';
  if (password.length > 128) return 'PASSWORD_TOO_LONG';
  if (!/\p{L}/u.test(password)) return 'PASSWORD_NEEDS_LETTER';
  if (!/\d/.test(password)) return 'PASSWORD_NEEDS_DIGIT';
  return null;
}

function generateCode(): string {
  return crypto.randomInt(100000, 999999).toString();
}

function generateRefreshToken(): string {
  return crypto.randomBytes(40).toString('hex');
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function generateCsrfToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

// Set CSRF cookie (readable by JS)
function setCsrfCookie(reply: FastifyReply) {
  const csrfToken = generateCsrfToken();
  reply.setCookie('futureup_csrf', csrfToken, {
    httpOnly: false, // JS must read this
    secure: IS_PROD,
    sameSite: IS_PROD ? 'strict' as const : 'lax' as const,
    path: '/',
    maxAge: 15 * 60,
  });
}

// ==========================================
// MOBILE CLIENT (X-Client: mobile)
// ==========================================
// The mobile app keeps its tokens in the device keychain: login/refresh return the refresh token in the
// response body instead of cookies, refresh/logout read it from the request body. No cookies → no CSRF.

/** Lifetime of an access token (seconds) — matches `sign.expiresIn` in app.ts. */
export const ACCESS_TOKEN_TTL_SEC = 15 * 60;

export function isMobileClient(request: FastifyRequest): boolean {
  return String(request.headers['x-client'] || '').trim().toLowerCase() === 'mobile';
}

/** Refresh token sent in the JSON body by the mobile app (string of sane length) or undefined. */
function bodyRefreshToken(request: FastifyRequest): string | undefined {
  const v = (request.body as { refreshToken?: unknown } | undefined)?.refreshToken;
  return typeof v === 'string' && v.length > 0 && v.length <= 256 ? v : undefined;
}

// Issue access + refresh tokens. Web: as cookies (+ CSRF cookie). Mobile: returned to the caller, no cookies.
async function issueTokenPair(
  server: FastifyInstance,
  reply: FastifyReply,
  payload: { id: string; role: string; type: 'admin' | 'teacher' | 'student' | 'parent' },
  mobile = false,
): Promise<{ accessToken: string; refreshToken: string }> {
  // Refresh-token family = the session; its id travels in the access token (sid) so that push
  // devices can be bound to the session and removed with it.
  const family = crypto.randomUUID();

  // Access token (15 min JWT)
  const accessToken = server.jwt.sign({ ...payload, sid: family });
  if (!mobile) reply.setCookie('futureup_token', accessToken, ACCESS_COOKIE_OPTIONS);

  // Refresh token (7 days, stored hashed in DB)
  const rawRefresh = generateRefreshToken();
  await server.prisma.refreshToken.create({
    data: {
      token: hashToken(rawRefresh),
      userId: payload.id,
      userType: payload.type,
      family,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  });
  if (!mobile) {
    reply.setCookie('futureup_refresh', rawRefresh, REFRESH_COOKIE_OPTIONS);
    // CSRF token
    setCsrfCookie(reply);
  }

  return { accessToken, refreshToken: rawRefresh };
}

// Web flavour: cookies only, returns the access token (kept for every legacy login endpoint).
async function issueTokens(
  server: FastifyInstance,
  reply: FastifyReply,
  payload: { id: string; role: string; type: 'admin' | 'teacher' | 'student' | 'parent' },
) {
  return (await issueTokenPair(server, reply, payload)).accessToken;
}

// ==========================================
// LOCKOUT HELPERS
// ==========================================

interface LockableUser {
  id: string;
  failedLoginAttempts: number;
  lockedUntil: Date | null;
}

function isLocked(user: LockableUser): { locked: boolean; minutesRemaining?: number } {
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    const mins = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000);
    return { locked: true, minutesRemaining: mins };
  }
  return { locked: false };
}

async function recordFailedLogin(
  server: FastifyInstance,
  model: 'user' | 'teacher' | 'student' | 'parent',
  user: LockableUser,
  request: FastifyRequest,
  email: string,
) {
  const attempts = user.failedLoginAttempts + 1;
  const lockData: any = { failedLoginAttempts: attempts };

  if (attempts >= MAX_FAILED_ATTEMPTS) {
    lockData.lockedUntil = new Date(Date.now() + LOCKOUT_DURATION_MS);
    await auditLog(server.prisma, request, {
      event: 'ACCOUNT_LOCKED',
      userId: user.id,
      userType: model,
      email,
      metadata: { attempts },
    });
  }

  await (server.prisma[model] as any).update({
    where: { id: user.id },
    data: lockData,
  });

  await auditLog(server.prisma, request, {
    event: 'LOGIN_FAILED',
    userId: user.id,
    userType: model,
    email,
    metadata: { reason: 'invalid_password', attempts },
  });
}

async function resetFailedAttempts(
  server: FastifyInstance,
  model: 'user' | 'teacher' | 'student' | 'parent',
  userId: string,
) {
  await (server.prisma[model] as any).update({
    where: { id: userId },
    data: { failedLoginAttempts: 0, lockedUntil: null },
  });
}

// ==========================================
// AUTH ROUTES
// ==========================================

/** Per-IP login requests per minute (generous: one school NAT = one IP for a whole class). */
export const LOGIN_PER_IP_PER_MINUTE = 100;
/** Login requests per account e-mail per minute (any IP). */
export const LOGIN_ATTEMPTS_PER_EMAIL = 10;
export const loginAttempts = createAttemptLimiter(LOGIN_ATTEMPTS_PER_EMAIL, 60_000);
/** A just-rotated refresh token presented again within this window is a race, not a replay. */
export const REFRESH_GRACE_MS = 30_000;

export async function authRoutes(server: FastifyInstance) {
  const authRateLimit = { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } };
  // Login is per-IP limited loosely: a whole class (~40) logs in from one school NAT. Brute force is
  // stopped per account: LOGIN_ATTEMPTS_PER_EMAIL per minute (429) and the MAX_FAILED_ATTEMPTS lockout.
  const loginRateLimit = { config: { rateLimit: { max: LOGIN_PER_IP_PER_MINUTE, timeWindow: '1 minute' } } };
  const tooManyForAccount = (reply: FastifyReply) =>
    reply.status(429).send({ success: false, code: 'TOO_MANY_LOGIN_ATTEMPTS', message: 'Too many login attempts for this account, try again in a minute' });

  // POST /login - Admin login (legacy, still works)
  server.post('/login', loginRateLimit, async (request, reply) => {
    const { email, password } = request.body as { email: string; password: string };

    if (!email || !password) {
      return reply.status(400).send({ success: false, code: 'CREDENTIALS_REQUIRED', message: 'Email and password are required' });
    }

    const emailLower = email.toLowerCase().trim();
    if (!loginAttempts.take(emailLower)) return tooManyForAccount(reply);
    const user = await server.prisma.user.findUnique({ where: { email: emailLower } });

    if (!user || !user.isActive) {
      await auditLog(server.prisma, request, { event: 'LOGIN_FAILED', email: emailLower, metadata: { reason: 'user_not_found' } });
      return reply.status(401).send({ success: false, code: 'INVALID_CREDENTIALS', message: 'Invalid credentials' });
    }

    // Lockout check
    const lockStatus = isLocked(user);
    if (lockStatus.locked) {
      return reply.status(423).send({ success: false, code: 'ACCOUNT_LOCKED', minutes: lockStatus.minutesRemaining, message: `Account locked. Try again in ${lockStatus.minutesRemaining} minutes.` });
    }

    const valid = await bcrypt.compare(password, user.password);
    if (!valid) {
      await recordFailedLogin(server, 'user', user, request, emailLower);
      return reply.status(401).send({ success: false, code: 'INVALID_CREDENTIALS', message: 'Invalid credentials' });
    }

    await resetFailedAttempts(server, 'user', user.id);
    const token = await issueTokens(server, reply, { id: user.id, role: user.role, type: 'admin' });

    await auditLog(server.prisma, request, { event: 'LOGIN_SUCCESS', userId: user.id, userType: 'admin', email: emailLower });

    return reply.send({
      success: true,
      data: {
        token,
        user: { id: user.id, email: user.email, name: user.name, role: user.role, avatar: user.avatar, mustChangePassword: user.mustChangePassword },
      },
    });
  });

  // POST /teacher/login - Teacher login (legacy, still works)
  server.post('/teacher/login', loginRateLimit, async (request, reply) => {
    const { email, password } = request.body as { email: string; password: string };

    if (!email || !password) {
      return reply.status(400).send({ success: false, code: 'CREDENTIALS_REQUIRED', message: 'Email and password are required' });
    }

    const emailLower = email.toLowerCase().trim();
    if (!loginAttempts.take(emailLower)) return tooManyForAccount(reply);
    const teacher = await server.prisma.teacher.findUnique({ where: { email: emailLower } });

    if (!teacher || !teacher.isActive || !teacher.password) {
      await auditLog(server.prisma, request, { event: 'LOGIN_FAILED', email: emailLower, metadata: { reason: 'user_not_found' } });
      return reply.status(401).send({ success: false, code: 'INVALID_CREDENTIALS', message: 'Invalid credentials' });
    }

    const lockStatus = isLocked(teacher);
    if (lockStatus.locked) {
      return reply.status(423).send({ success: false, code: 'ACCOUNT_LOCKED', minutes: lockStatus.minutesRemaining, message: `Account locked. Try again in ${lockStatus.minutesRemaining} minutes.` });
    }

    const valid = await bcrypt.compare(password, teacher.password);
    if (!valid) {
      await recordFailedLogin(server, 'teacher', teacher, request, emailLower);
      return reply.status(401).send({ success: false, code: 'INVALID_CREDENTIALS', message: 'Invalid credentials' });
    }

    await resetFailedAttempts(server, 'teacher', teacher.id);
    const token = await issueTokens(server, reply, { id: teacher.id, role: 'teacher', type: 'teacher' });

    await auditLog(server.prisma, request, { event: 'LOGIN_SUCCESS', userId: teacher.id, userType: 'teacher', email: emailLower });

    return reply.send({
      success: true,
      data: {
        token,
        user: {
          id: teacher.id, email: teacher.email,
          nameAz: teacher.nameAz, nameRu: teacher.nameRu, nameEn: teacher.nameEn,
          photo: teacher.photo,
          mustChangePassword: teacher.mustChangePassword,
        },
      },
    });
  });

  // ==========================================
  // UNIFIED LOGIN — searches all 4 tables
  // ==========================================
  server.post('/unified-login', loginRateLimit, async (request, reply) => {
    const { email, password } = request.body as { email: string; password: string };

    if (!email || !password) {
      return reply.status(400).send({ success: false, code: 'CREDENTIALS_REQUIRED', message: 'Email and password are required' });
    }

    const emailLower = email.toLowerCase().trim();
    if (!loginAttempts.take(emailLower)) return tooManyForAccount(reply);
    const mobile = isMobileClient(request);
    // Web: cookies, body { token }. Mobile: no cookies, body { token, refreshToken, expiresIn }.
    // The app is for students only: other accounts get no tokens at all (the password was right, so
    // the failed-attempt counter is reset as for any successful check).
    const mobileStudentsOnly = async (userType: string, userId: string) => {
      await auditLog(server.prisma, request, { event: 'LOGIN_REJECTED_MOBILE', userId, userType, email: emailLower });
      return reply.status(403).send({ success: false, code: 'MOBILE_STUDENTS_ONLY', message: 'The mobile app is for students only' });
    };
    const login = async (payload: { id: string; role: string; type: 'admin' | 'teacher' | 'student' | 'parent' }) => {
      const t = await issueTokenPair(server, reply, payload, mobile);
      return mobile
        ? { token: t.accessToken, refreshToken: t.refreshToken, expiresIn: ACCESS_TOKEN_TTL_SEC }
        : { token: t.accessToken };
    };

    // 1. Check Admin (User table)
    const admin = await server.prisma.user.findUnique({ where: { email: emailLower } });
    if (admin && admin.isActive) {
      const lockStatus = isLocked(admin);
      if (lockStatus.locked) {
        return reply.status(423).send({ success: false, code: 'ACCOUNT_LOCKED', minutes: lockStatus.minutesRemaining, message: `ACCOUNT_LOCKED:${lockStatus.minutesRemaining}` });
      }
      const valid = await bcrypt.compare(password, admin.password);
      if (valid) {
        await resetFailedAttempts(server, 'user', admin.id);
        if (mobile) return mobileStudentsOnly('admin', admin.id);
        const tokens = await login({ id: admin.id, role: admin.role, type: 'admin' });
        await auditLog(server.prisma, request, { event: 'LOGIN_SUCCESS', userId: admin.id, userType: 'admin', email: emailLower });
        return reply.send({
          success: true,
          data: {
            ...tokens, type: 'admin', redirect: admin.mustChangePassword ? CHANGE_PASSWORD_PATH : adminHome(admin.role),
            mustChangePassword: admin.mustChangePassword,
            user: { id: admin.id, email: admin.email, name: admin.name, role: admin.role, avatar: admin.avatar, mustChangePassword: admin.mustChangePassword },
          },
        });
      }
      await recordFailedLogin(server, 'user', admin, request, emailLower);
    }

    // 2. Check Teacher
    const teacher = await server.prisma.teacher.findUnique({ where: { email: emailLower } });
    if (teacher && teacher.isActive && teacher.password) {
      const lockStatus = isLocked(teacher);
      if (lockStatus.locked) {
        return reply.status(423).send({ success: false, code: 'ACCOUNT_LOCKED', minutes: lockStatus.minutesRemaining, message: `ACCOUNT_LOCKED:${lockStatus.minutesRemaining}` });
      }
      const valid = await bcrypt.compare(password, teacher.password);
      if (valid) {
        await resetFailedAttempts(server, 'teacher', teacher.id);
        if (mobile) return mobileStudentsOnly('teacher', teacher.id);
        const tokens = await login({ id: teacher.id, role: 'teacher', type: 'teacher' });
        await auditLog(server.prisma, request, { event: 'LOGIN_SUCCESS', userId: teacher.id, userType: 'teacher', email: emailLower });
        return reply.send({
          success: true,
          data: {
            ...tokens, type: 'teacher', redirect: teacher.mustChangePassword ? CHANGE_PASSWORD_PATH : '/lms/teacher',
            mustChangePassword: teacher.mustChangePassword,
            user: { id: teacher.id, email: teacher.email, nameAz: teacher.nameAz, nameRu: teacher.nameRu, nameEn: teacher.nameEn, photo: teacher.photo, mustChangePassword: teacher.mustChangePassword },
          },
        });
      }
      await recordFailedLogin(server, 'teacher', teacher, request, emailLower);
    }

    // 3. Check Student
    const student = await server.prisma.student.findUnique({ where: { email: emailLower } });
    if (student && student.password) {
      const lockStatus = isLocked(student);
      if (lockStatus.locked) {
        return reply.status(423).send({ success: false, code: 'ACCOUNT_LOCKED', minutes: lockStatus.minutesRemaining, message: `ACCOUNT_LOCKED:${lockStatus.minutesRemaining}` });
      }
      const valid = await bcrypt.compare(password, student.password);
      if (valid) {
        if (!student.isActive) {
          return reply.status(403).send({ success: false, code: 'ACCOUNT_INACTIVE', message: 'ACCOUNT_PENDING_APPROVAL' });
        }
        await resetFailedAttempts(server, 'student', student.id);
        await server.prisma.student.update({ where: { id: student.id }, data: { lastLoginAt: new Date() } });
        const tokens = await login({ id: student.id, role: 'student', type: 'student' });
        await auditLog(server.prisma, request, { event: 'LOGIN_SUCCESS', userId: student.id, userType: 'student', email: emailLower });
        return reply.send({
          success: true,
          data: {
            ...tokens, type: 'student', redirect: student.mustChangePassword ? CHANGE_PASSWORD_PATH : '/lms/student',
            mustChangePassword: student.mustChangePassword,
            user: { id: student.id, email: student.email, name: student.name, photo: student.photo, mustChangePassword: student.mustChangePassword },
          },
        });
      }
      await recordFailedLogin(server, 'student', student, request, emailLower);
    }

    // 4. Check Parent
    const parent = await server.prisma.parent.findUnique({ where: { email: emailLower } });
    if (parent && parent.isActive) {
      const lockStatus = isLocked(parent);
      if (lockStatus.locked) {
        return reply.status(423).send({ success: false, code: 'ACCOUNT_LOCKED', minutes: lockStatus.minutesRemaining, message: `ACCOUNT_LOCKED:${lockStatus.minutesRemaining}` });
      }
      const valid = await bcrypt.compare(password, parent.password);
      if (valid) {
        await resetFailedAttempts(server, 'parent', parent.id);
        if (mobile) return mobileStudentsOnly('parent', parent.id);
        await server.prisma.parent.update({ where: { id: parent.id }, data: { lastLoginAt: new Date() } });
        const tokens = await login({ id: parent.id, role: 'parent', type: 'parent' });
        await auditLog(server.prisma, request, { event: 'LOGIN_SUCCESS', userId: parent.id, userType: 'parent', email: emailLower });
        return reply.send({
          success: true,
          data: {
            ...tokens, type: 'parent', redirect: parent.mustChangePassword ? CHANGE_PASSWORD_PATH : '/lms/parent',
            mustChangePassword: parent.mustChangePassword,
            user: { id: parent.id, email: parent.email, nameAz: parent.nameAz, nameRu: parent.nameRu, nameEn: parent.nameEn, avatar: parent.avatar, mustChangePassword: parent.mustChangePassword },
          },
        });
      }
      await recordFailedLogin(server, 'parent', parent, request, emailLower);
    }

    await auditLog(server.prisma, request, { event: 'LOGIN_FAILED', email: emailLower, metadata: { reason: 'no_match' } });
    return reply.status(401).send({ success: false, code: 'INVALID_CREDENTIALS', message: 'Invalid credentials' });
  });

  // ==========================================
  // TOKEN REFRESH — exchange refresh token for new access + refresh tokens
  // ==========================================
  // Mobile (X-Client: mobile): body { refreshToken } → body { token, refreshToken, expiresIn }, no cookies.
  server.post('/refresh', async (request, reply) => {
    const mobile = isMobileClient(request);
    const rawRefresh = mobile ? bodyRefreshToken(request) : request.cookies.futureup_refresh;

    if (!rawRefresh) {
      return reply.status(401).send({ success: false, message: 'No refresh token' });
    }

    const hashedToken = hashToken(rawRefresh);

    // Find the refresh token
    const storedToken = await server.prisma.refreshToken.findUnique({ where: { token: hashedToken } });

    if (!storedToken) {
      return reply.status(401).send({ success: false, message: 'Invalid refresh token' });
    }

    /**
     * A token that is already revoked:
     * - the immediately previous token of a live session, revoked by rotation less than
     *   REFRESH_GRACE_MS ago → a race (two tabs / requests refreshing at once, or a retry after a lost
     *   response): 401 REFRESH_RACE, the session stays valid (the client uses the newest token it has);
     * - anything else → replay of a stolen token: the whole family (session) is revoked.
     */
    const rejectRevoked = async (t: typeof storedToken) => {
      if (t.revokedAt && Date.now() - t.revokedAt.getTime() <= REFRESH_GRACE_MS) {
        const [latestRevoked, live] = await Promise.all([
          server.prisma.refreshToken.findFirst({ where: { family: t.family, revokedAt: { not: null } }, orderBy: { revokedAt: 'desc' }, select: { id: true } }),
          server.prisma.refreshToken.count({ where: { family: t.family, revokedAt: null, expiresAt: { gt: new Date() } } }),
        ]);
        if (latestRevoked?.id === t.id && live > 0) {
          await auditLog(server.prisma, request, {
            event: 'TOKEN_REFRESH_RACE', userId: t.userId, userType: t.userType, metadata: { family: t.family },
          });
          return reply.status(401).send({ success: false, code: 'REFRESH_RACE', message: 'This refresh token was just rotated; use the newest one' });
        }
      }
      await revokeFamily(server.prisma, t.family);
      if (!mobile) {
        reply.clearCookie('futureup_token', { path: '/' });
        reply.clearCookie('futureup_refresh', { path: '/api/auth' });
        reply.clearCookie('futureup_csrf', { path: '/' });
      }
      await auditLog(server.prisma, request, {
        event: 'TOKEN_REUSE_DETECTED',
        userId: t.userId,
        userType: t.userType,
        metadata: { family: t.family },
      });
      return reply.status(401).send({ success: false, code: 'TOKEN_REUSE', message: 'Token reuse detected. Please log in again.' });
    };

    if (storedToken.revokedAt) return rejectRevoked(storedToken);

    // Check expiry
    if (storedToken.expiresAt < new Date()) {
      return reply.status(401).send({ success: false, message: 'Refresh token expired' });
    }

    // Revoke current token atomically: of two concurrent refreshes with the same token only one wins
    const claim = await server.prisma.refreshToken.updateMany({
      where: { id: storedToken.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (claim.count !== 1) {
      const current = await server.prisma.refreshToken.findUnique({ where: { id: storedToken.id } });
      return rejectRevoked(current ?? storedToken);
    }

    // Issue new tokens in the same family
    const userType = storedToken.userType as 'admin' | 'teacher' | 'student' | 'parent';
    let role: string = userType;

    // Get current role (admin may have SUPER_ADMIN etc.)
    if (userType === 'admin') {
      const user = await server.prisma.user.findUnique({ where: { id: storedToken.userId } });
      if (!user || !user.isActive) return reply.status(401).send({ success: false, message: 'User deactivated' });
      role = user.role;
    } else {
      // A deactivated (or deleted) student / teacher / parent can no longer extend the session
      const select = { isActive: true } as const;
      const account = userType === 'student'
        ? await server.prisma.student.findUnique({ where: { id: storedToken.userId }, select })
        : userType === 'teacher'
          ? await server.prisma.teacher.findUnique({ where: { id: storedToken.userId }, select })
          : await server.prisma.parent.findUnique({ where: { id: storedToken.userId }, select });
      if (!account || !account.isActive) {
        await revokeUserSessions(server.prisma, storedToken.userId, storedToken.userType);
        return reply.status(401).send({ success: false, message: 'User deactivated' });
      }
    }

    // New access token
    const accessToken = server.jwt.sign({ id: storedToken.userId, role, type: userType, sid: storedToken.family });
    if (!mobile) reply.setCookie('futureup_token', accessToken, ACCESS_COOKIE_OPTIONS);

    // New refresh token (same family)
    const newRawRefresh = generateRefreshToken();
    await server.prisma.refreshToken.create({
      data: {
        token: hashToken(newRawRefresh),
        userId: storedToken.userId,
        userType: storedToken.userType,
        family: storedToken.family,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });
    if (!mobile) {
      reply.setCookie('futureup_refresh', newRawRefresh, REFRESH_COOKIE_OPTIONS);
      // New CSRF
      setCsrfCookie(reply);
    }

    await auditLog(server.prisma, request, {
      event: 'TOKEN_REFRESH',
      userId: storedToken.userId,
      userType: storedToken.userType,
    });

    if (mobile) {
      return reply.send({ success: true, data: { token: accessToken, refreshToken: newRawRefresh, expiresIn: ACCESS_TOKEN_TTL_SEC } });
    }
    return reply.send({ success: true });
  });

  // ==========================================
  // STUDENT REGISTRATION
  // ==========================================
  server.post('/student/register', authRateLimit, async (request, reply) => {
    const { name, email, password, phone } = request.body as {
      name: string; email: string; password: string; phone?: string;
    };

    if (!name || !email || !password) {
      return reply.status(400).send({ success: false, message: 'Name, email and password are required' });
    }

    if (password.length < 6) {
      return reply.status(400).send({ success: false, message: 'Password must be at least 6 characters' });
    }

    const emailLower = email.toLowerCase().trim();

    // Check if email already exists
    const existingStudent = await server.prisma.student.findUnique({ where: { email: emailLower } });
    if (existingStudent) {
      if (existingStudent.password) {
        return reply.status(409).send({ success: false, message: 'Email already registered' });
      }
      // Student created by admin — set password
      const hashed = await bcrypt.hash(password, 10);
      const updated = await server.prisma.student.update({
        where: { id: existingStudent.id },
        data: { password: hashed, name, phone, lastLoginAt: new Date() },
      });
      const token = await issueTokens(server, reply, { id: updated.id, role: 'student', type: 'student' });
      return reply.send({
        success: true,
        data: {
          token, type: 'student', redirect: '/lms/student',
          user: { id: updated.id, email: updated.email, name: updated.name, photo: updated.photo },
        },
      });
    }

    const existingUser = await server.prisma.user.findUnique({ where: { email: emailLower } });
    const existingTeacher = await server.prisma.teacher.findUnique({ where: { email: emailLower } });
    const existingParent = await server.prisma.parent.findUnique({ where: { email: emailLower } });
    if (existingUser || existingTeacher || existingParent) {
      return reply.status(409).send({ success: false, message: 'Email already registered' });
    }

    const hashed = await bcrypt.hash(password, 10);
    const student = await server.prisma.student.create({
      data: { name, email: emailLower, password: hashed, phone, isActive: false, emailVerified: false },
    });

    // Send verification email
    const code = generateCode();
    await server.prisma.verificationToken.create({
      data: { email: emailLower, code, type: 'EMAIL_VERIFICATION', userType: 'student', expiresAt: new Date(Date.now() + 15 * 60 * 1000) },
    });
    const emailContent = emailVerificationCode(code, name);
    await sendEmail(emailLower, emailContent.subject, emailContent.html);

    return reply.status(201).send({
      success: true,
      message: 'REGISTRATION_PENDING',
      data: { name: student.name, email: student.email, requiresVerification: true },
    });
  });

  // ==========================================
  // PARENT REGISTRATION
  // ==========================================
  server.post('/parent/register', authRateLimit, async (request, reply) => {
    const { nameAz, nameRu, nameEn, email, password, phone } = request.body as {
      nameAz: string; nameRu: string; nameEn: string; email: string; password: string; phone?: string;
    };

    if (!nameAz || !email || !password) {
      return reply.status(400).send({ success: false, message: 'Name, email and password are required' });
    }

    if (password.length < 6) {
      return reply.status(400).send({ success: false, message: 'Password must be at least 6 characters' });
    }

    const emailLower = email.toLowerCase().trim();

    const existingParent = await server.prisma.parent.findUnique({ where: { email: emailLower } });
    const existingUser = await server.prisma.user.findUnique({ where: { email: emailLower } });
    const existingTeacher = await server.prisma.teacher.findUnique({ where: { email: emailLower } });
    const existingStudent = await server.prisma.student.findUnique({ where: { email: emailLower } });

    if (existingParent || existingUser || existingTeacher || existingStudent) {
      return reply.status(409).send({ success: false, message: 'Email already registered' });
    }

    const hashed = await bcrypt.hash(password, 10);
    const parent = await server.prisma.parent.create({
      data: {
        nameAz, nameRu: nameRu || nameAz, nameEn: nameEn || nameAz,
        email: emailLower, password: hashed, phone, emailVerified: false,
      },
    });

    const code = generateCode();
    await server.prisma.verificationToken.create({
      data: { email: emailLower, code, type: 'EMAIL_VERIFICATION', userType: 'parent', expiresAt: new Date(Date.now() + 15 * 60 * 1000) },
    });
    const emailContent = emailVerificationCode(code, nameAz);
    await sendEmail(emailLower, emailContent.subject, emailContent.html);

    return reply.status(201).send({
      success: true,
      message: 'VERIFICATION_REQUIRED',
      data: { email: parent.email, nameAz: parent.nameAz, requiresVerification: true },
    });
  });

  // ==========================================
  // GET /me
  // ==========================================
  server.get('/me', { preHandler: [anyAuth] }, async (request, reply) => {
    const { id, type } = request.user;

    if (type === 'admin') {
      const user = await server.prisma.user.findUnique({
        where: { id }, select: { id: true, email: true, name: true, role: true, avatar: true, createdAt: true, mustChangePassword: true },
      });
      if (!user) return reply.status(404).send({ success: false, message: 'User not found' });
      return reply.send({ success: true, data: { ...user, type: 'admin' } });
    }

    if (type === 'teacher') {
      const teacher = await server.prisma.teacher.findUnique({
        where: { id }, select: { id: true, email: true, nameAz: true, nameRu: true, nameEn: true, photo: true, specialization: true, createdAt: true, mustChangePassword: true },
      });
      if (!teacher) return reply.status(404).send({ success: false, message: 'Teacher not found' });
      return reply.send({ success: true, data: { ...teacher, type: 'teacher' } });
    }

    if (type === 'student') {
      const student = await server.prisma.student.findUnique({
        where: { id }, select: { id: true, email: true, name: true, phone: true, photo: true, createdAt: true, mustChangePassword: true },
      });
      if (!student) return reply.status(404).send({ success: false, message: 'Student not found' });
      if (request.user.viewAs) {
        // Read-only "view as student": the student's temporary password does not block the viewer
        return reply.send({ success: true, data: { ...student, mustChangePassword: false, type: 'student', viewAs: request.user.viewAs, readOnly: true } });
      }
      return reply.send({ success: true, data: { ...student, type: 'student' } });
    }

    if (type === 'parent') {
      const parent = await server.prisma.parent.findUnique({
        where: { id }, select: { id: true, email: true, nameAz: true, nameRu: true, nameEn: true, phone: true, avatar: true, createdAt: true, mustChangePassword: true },
      });
      if (!parent) return reply.status(404).send({ success: false, message: 'Parent not found' });
      return reply.send({ success: true, data: { ...parent, type: 'parent' } });
    }

    return reply.status(400).send({ success: false, message: 'Invalid user type' });
  });

  // ==========================================
  // VERIFY EMAIL
  // ==========================================
  server.post('/verify-email', authRateLimit, async (request, reply) => {
    const { email, code } = request.body as { email: string; code: string };
    if (!email || !code) return reply.status(400).send({ success: false, message: 'Email and code are required' });

    const emailLower = email.toLowerCase().trim();
    const token = await server.prisma.verificationToken.findFirst({
      where: { email: emailLower, code, type: 'EMAIL_VERIFICATION', used: false, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });

    if (!token) return reply.status(400).send({ success: false, message: 'Invalid or expired code' });

    await server.prisma.verificationToken.update({ where: { id: token.id }, data: { used: true } });

    if (token.userType === 'student') {
      const student = await server.prisma.student.update({ where: { email: emailLower }, data: { emailVerified: true } });
      if (student.isActive) {
        const jwt = await issueTokens(server, reply, { id: student.id, role: 'student', type: 'student' });
        return reply.send({
          success: true, message: 'EMAIL_VERIFIED',
          data: { token: jwt, type: 'student', redirect: '/lms/student', user: { id: student.id, email: student.email, name: student.name, photo: student.photo } },
        });
      }
      return reply.send({ success: true, message: 'EMAIL_VERIFIED_PENDING_APPROVAL', data: { email: student.email, name: student.name } });
    }

    if (token.userType === 'parent') {
      const parent = await server.prisma.parent.update({ where: { email: emailLower }, data: { emailVerified: true, isActive: true, lastLoginAt: new Date() } });
      const jwt = await issueTokens(server, reply, { id: parent.id, role: 'parent', type: 'parent' });
      return reply.send({
        success: true, message: 'EMAIL_VERIFIED',
        data: { token: jwt, type: 'parent', redirect: '/lms/parent', user: { id: parent.id, email: parent.email, nameAz: parent.nameAz, nameRu: parent.nameRu, nameEn: parent.nameEn, avatar: parent.avatar } },
      });
    }

    return reply.send({ success: true, message: 'EMAIL_VERIFIED' });
  });

  // ==========================================
  // RESEND VERIFICATION CODE
  // ==========================================
  server.post('/resend-code', authRateLimit, async (request, reply) => {
    const { email, type } = request.body as { email: string; type?: 'EMAIL_VERIFICATION' | 'PASSWORD_RESET' };
    if (!email) return reply.status(400).send({ success: false, message: 'Email is required' });

    const emailLower = email.toLowerCase().trim();
    const tokenType = type || 'EMAIL_VERIFICATION';
    let userName = '', userType = '';

    const student = await server.prisma.student.findUnique({ where: { email: emailLower } });
    if (student) { userName = student.name; userType = 'student'; }
    if (!userType) { const parent = await server.prisma.parent.findUnique({ where: { email: emailLower } }); if (parent) { userName = parent.nameAz; userType = 'parent'; } }
    if (!userType) { const teacher = await server.prisma.teacher.findUnique({ where: { email: emailLower } }); if (teacher) { userName = teacher.nameAz; userType = 'teacher'; } }
    if (!userType) { const admin = await server.prisma.user.findUnique({ where: { email: emailLower } }); if (admin) { userName = admin.name; userType = 'admin'; } }

    if (!userType) return reply.send({ success: true, message: 'If the email exists, a code has been sent' });

    await server.prisma.verificationToken.updateMany({ where: { email: emailLower, type: tokenType, used: false }, data: { used: true } });

    const code = generateCode();
    await server.prisma.verificationToken.create({
      data: { email: emailLower, code, type: tokenType, userType, expiresAt: new Date(Date.now() + 15 * 60 * 1000) },
    });

    const emailContent = tokenType === 'PASSWORD_RESET' ? emailPasswordReset(code, userName) : emailVerificationCode(code, userName);
    await sendEmail(emailLower, emailContent.subject, emailContent.html);

    return reply.send({ success: true, message: 'If the email exists, a code has been sent' });
  });

  // ==========================================
  // FORGOT PASSWORD
  // ==========================================
  server.post('/forgot-password', authRateLimit, async (request, reply) => {
    const { email } = request.body as { email: string };
    if (!email) return reply.status(400).send({ success: false, message: 'Email is required' });

    const emailLower = email.toLowerCase().trim();
    let userName = '', userType = '';

    // emailVerified is not required: accounts created by the school (admin panel) never went through
    // e-mail verification, and the code goes only to this mailbox — using it proves the mailbox is
    // the owner's (reset-password then marks the address verified). Inactive accounts (incl. pending
    // self-registrations) still get nothing.
    const student = await server.prisma.student.findUnique({ where: { email: emailLower } });
    if (student && student.password && student.isActive) { userName = student.name; userType = 'student'; }
    if (!userType) { const parent = await server.prisma.parent.findUnique({ where: { email: emailLower } }); if (parent && parent.isActive) { userName = parent.nameAz; userType = 'parent'; } }
    if (!userType) { const teacher = await server.prisma.teacher.findUnique({ where: { email: emailLower } }); if (teacher && teacher.password && teacher.isActive) { userName = teacher.nameAz; userType = 'teacher'; } }
    if (!userType) { const admin = await server.prisma.user.findUnique({ where: { email: emailLower } }); if (admin && admin.isActive) { userName = admin.name; userType = 'admin'; } }

    if (!userType) return reply.send({ success: true, message: 'If the email exists, a reset code has been sent' });

    await server.prisma.verificationToken.updateMany({ where: { email: emailLower, type: 'PASSWORD_RESET', used: false }, data: { used: true } });

    const code = generateCode();
    await server.prisma.verificationToken.create({
      data: { email: emailLower, code, type: 'PASSWORD_RESET', userType, expiresAt: new Date(Date.now() + 15 * 60 * 1000) },
    });

    // Not awaited: the response time must not reveal whether the account exists
    const emailContent = emailPasswordReset(code, userName);
    Promise.resolve(sendEmail(emailLower, emailContent.subject, emailContent.html))
      .catch((err) => request.log.error({ err }, 'password reset e-mail failed'));

    return reply.send({ success: true, message: 'If the email exists, a reset code has been sent' });
  });

  // ==========================================
  // RESET PASSWORD
  // ==========================================
  server.post('/reset-password', authRateLimit, async (request, reply) => {
    const { email, code, newPassword } = request.body as { email: string; code: string; newPassword: string };
    if (!email || !code || !newPassword) return reply.status(400).send({ success: false, message: 'Email, code and new password are required' });
    // Same policy as change-password
    const policyError = passwordPolicyError(newPassword);
    if (policyError) {
      return reply.status(400).send({ success: false, code: policyError, message: 'Password must be at least 8 characters and contain a letter and a digit' });
    }

    const emailLower = email.toLowerCase().trim();
    const token = await server.prisma.verificationToken.findFirst({
      where: { email: emailLower, code, type: 'PASSWORD_RESET', used: false, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });

    if (!token) return reply.status(400).send({ success: false, message: 'Invalid or expired code' });

    await server.prisma.verificationToken.update({ where: { id: token.id }, data: { used: true } });

    const hashed = await bcrypt.hash(newPassword, 10);

    let resetUserId: string | null = null;
    // The code came from this mailbox, so the address is verified now
    if (token.userType === 'student') resetUserId = (await server.prisma.student.update({ where: { email: emailLower }, data: { password: hashed, failedLoginAttempts: 0, lockedUntil: null, mustChangePassword: false, emailVerified: true } })).id;
    else if (token.userType === 'parent') resetUserId = (await server.prisma.parent.update({ where: { email: emailLower }, data: { password: hashed, failedLoginAttempts: 0, lockedUntil: null, mustChangePassword: false, emailVerified: true } })).id;
    else if (token.userType === 'teacher') resetUserId = (await server.prisma.teacher.update({ where: { email: emailLower }, data: { password: hashed, failedLoginAttempts: 0, lockedUntil: null, mustChangePassword: false } })).id;
    else if (token.userType === 'admin') resetUserId = (await server.prisma.user.update({ where: { email: emailLower }, data: { password: hashed, failedLoginAttempts: 0, lockedUntil: null, mustChangePassword: false } })).id;

    // A reset means the old password may be known to someone else: end every session of the account
    if (resetUserId) await revokeUserSessions(server.prisma, resetUserId, token.userType);

    await auditLog(server.prisma, request, { event: 'PASSWORD_RESET', userType: token.userType, email: emailLower });

    return reply.send({ success: true, message: 'Password reset successfully' });
  });

  // ==========================================
  // CHANGE PASSWORD — any logged-in user (student / teacher / parent / admin).
  // Also the way out of the forced change of a temporary password (mustChangePassword).
  // CSRF: not in the skip list of app.ts, so the double-submit header is required with the cookie.
  // ==========================================
  // Rate limit per account (not per IP): a whole class behind one school NAT changes passwords at once.
  const changePasswordRateLimit = {
    rateLimit: {
      max: 10,
      timeWindow: '1 minute',
      keyGenerator: (req: FastifyRequest) => {
        try {
          const token = req.cookies.futureup_token || req.headers.authorization?.replace(/^Bearer\s+/i, '');
          const p = token ? server.jwt.verify<{ id: string; type: string }>(token) : null;
          if (p?.id) return `change-password:${p.type}:${p.id}`;
        } catch { /* invalid / expired token — fall back to the IP (the request gets 401 anyway) */ }
        return `change-password:ip:${req.ip}`;
      },
    },
  };
  server.post('/change-password', { preHandler: [anyAuth], config: changePasswordRateLimit }, async (request, reply) => {
    const { id, type } = request.user;
    const { currentPassword, newPassword } = (request.body || {}) as { currentPassword?: unknown; newPassword?: unknown };

    if (typeof currentPassword !== 'string' || !currentPassword || typeof newPassword !== 'string' || !newPassword) {
      return reply.status(400).send({ success: false, code: 'PASSWORD_REQUIRED', message: 'Current and new password are required' });
    }

    const model = type === 'admin' ? 'user' : type;
    if (!['user', 'teacher', 'student', 'parent'].includes(model)) {
      return reply.status(400).send({ success: false, message: 'Invalid user type' });
    }
    const account = await (server.prisma[model as 'user'] as any).findUnique({
      where: { id },
      select: { id: true, email: true, password: true, isActive: true },
    }) as { id: string; email: string | null; password: string | null; isActive: boolean } | null;
    if (!account || !account.password || (type !== 'student' && !account.isActive)) {
      return reply.status(401).send({ success: false, message: 'Unauthorized' });
    }

    const currentOk = await bcrypt.compare(currentPassword, account.password);
    if (!currentOk) {
      await auditLog(server.prisma, request, {
        event: 'PASSWORD_CHANGE_FAILED', userId: id, userType: type, email: account.email || undefined,
        metadata: { reason: 'invalid_current_password' },
      });
      return reply.status(400).send({ success: false, code: 'INVALID_CURRENT_PASSWORD', message: 'Current password is incorrect' });
    }

    const policyError = passwordPolicyError(newPassword);
    if (policyError) {
      return reply.status(400).send({ success: false, code: policyError, message: 'Password must be at least 8 characters and contain a letter and a digit' });
    }
    if (newPassword === currentPassword || (await bcrypt.compare(newPassword, account.password))) {
      return reply.status(400).send({ success: false, code: 'PASSWORD_SAME_AS_CURRENT', message: 'New password must differ from the current one' });
    }

    const hashed = await bcrypt.hash(newPassword, 10);
    await (server.prisma[model as 'user'] as any).update({
      where: { id },
      data: { password: hashed, mustChangePassword: false, failedLoginAttempts: 0, lockedUntil: null },
    });

    // End every other session of the account; the session that changed the password stays logged in
    // (web: refresh cookie, mobile: body.refreshToken).
    const currentRefresh = isMobileClient(request) ? bodyRefreshToken(request) : request.cookies.futureup_refresh;
    const keepFamily = await familyOfRefreshToken(server.prisma, currentRefresh, id, type);
    await revokeUserSessions(server.prisma, id, type, keepFamily);

    await auditLog(server.prisma, request, { event: 'PASSWORD_CHANGED', userId: id, userType: type, email: account.email || undefined });
    logServerEvent(server.prisma, request, { type: 'password_change' });

    const adminRole = type === 'admin'
      ? (await server.prisma.user.findUnique({ where: { id }, select: { role: true } }))?.role
      : undefined;
    const redirect = type === 'admin' ? adminHome(adminRole) : `/lms/${type}`;
    return reply.send({ success: true, message: 'Password changed', data: { redirect, mustChangePassword: false } });
  });

  // ==========================================
  // LOGOUT — revoke refresh token + clear cookies
  // ==========================================
  // Mobile (X-Client: mobile): body { refreshToken } — that refresh token is revoked.
  server.post('/logout', async (request, reply) => {
    const mobile = isMobileClient(request);
    // Revoke refresh token in DB
    const rawRefresh = mobile ? bodyRefreshToken(request) : request.cookies.futureup_refresh;
    let owner: { userId: string; userType: string } | null = null;
    if (rawRefresh) {
      const hashedToken = hashToken(rawRefresh);
      const row = await server.prisma.refreshToken.findUnique({ where: { token: hashedToken }, select: { userId: true, userType: true, family: true } });
      // End the whole session (every token of the family, also one rotated meanwhile) and its push devices
      if (row) {
        owner = { userId: row.userId, userType: row.userType };
        await revokeFamily(server.prisma, row.family);
      }
    }

    // Try to get user info for audit
    try {
      await request.jwtVerify();
      owner = { userId: (request.user as any).id, userType: (request.user as any).type };
      await auditLog(server.prisma, request, {
        event: 'LOGOUT',
        userId: (request.user as any).id,
        userType: (request.user as any).type,
      });
    } catch {
      // Token expired or invalid — still clear cookies
    }

    // Mobile: stop pushes to this phone. The owner comes from the access token or the refresh token,
    // so a logout with an expired access token still removes the device.
    const deviceToken = (request.body as { deviceToken?: unknown } | undefined)?.deviceToken;
    if (owner && typeof deviceToken === 'string' && deviceToken.length <= 200) {
      await removeDevice(server.prisma, deviceToken, owner.userId, owner.userType);
    }

    reply.clearCookie('futureup_token', { path: '/' });
    reply.clearCookie('futureup_refresh', { path: '/api/auth' });
    reply.clearCookie('futureup_csrf', { path: '/' });
    reply.clearCookie('futureup_viewas', { path: '/' });
    return reply.send({ success: true, message: 'Logged out' });
  });
}
