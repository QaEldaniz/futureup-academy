import bcrypt from 'bcrypt';
import { bug } from '@futureup/lab-bugs';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Prisma } from '../db.js';
import { userDto } from '../lib/dto.js';
import { ApiError, msgError, type LocalizedText } from '../lib/errors.js';
import type { MsgId } from '../lib/messages.js';
import type { BuyerTokenPayload } from '../lib/tenant.js';
import { checkBirthDate, checkEmail, checkName, checkPassword, normalizePhone } from '../lib/validators.js';
import { BUYER_SECURITY, errors, TENANT_SECURITY } from '../schemas.js';

const BUYER_TOKEN_TTL = '7d';
/** ACC-11: 5 failed logins in a row → 15 minutes lock. */
const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;

interface RegisterBody {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  password?: string;
  passwordConfirm?: string;
  birthDate?: string;
  acceptTerms?: boolean;
}

/** Case-insensitive e-mail lookup (DATA-1); BUG-ACC-08 makes it an exact, case-sensitive match. */
function emailWhere(tenantId: string, email: string): Prisma.UserWhereInput {
  return bug('BUG-ACC-08') ? { tenantId, email } : { tenantId, email: { equals: email, mode: 'insensitive' } };
}

export async function authRoutes(app: FastifyInstance) {
  const authLimit = { max: app.labConfig.authRateLimitMax, timeWindow: '1 minute' };

  app.post<{ Body: RegisterBody }>('/register', {
    config: { rateLimit: authLimit },
    schema: {
      tags: ['Auth'],
      summary: 'Register a buyer',
      description:
        'ACC-1…ACC-8, API-10. First and last name 2–50 letters (Latin, Cyrillic, Azerbaijani), unique email (case-insensitive), ' +
        'phone +994 50 123 45 67 | +994501234567 | 0501234567 (saved as +994501234567, unique), password 8–64 with a letter and a digit, ' +
        '`passwordConfirm` equal to the password, age 16+ by the Baku date, `acceptTerms: true`. Field errors → 422 VALIDATION_ERROR with ' +
        '`error.fields` (MSG-1…MSG-11 in the language of Accept-Language); taken email / phone → 409.',
      security: TENANT_SECURITY,
      body: {
        type: 'object',
        additionalProperties: false,
        properties: {
          firstName: { type: 'string', maxLength: 200, examples: ['Aysel'] },
          lastName: { type: 'string', maxLength: 200, examples: ['Məmmədova'] },
          email: { type: 'string', maxLength: 400, examples: ['aysel.m@mail.az'] },
          phone: { type: 'string', maxLength: 40, examples: ['+994 50 123 45 67'] },
          password: { type: 'string', maxLength: 400, examples: ['Parol2026'] },
          passwordConfirm: { type: 'string', maxLength: 400, examples: ['Parol2026'] },
          birthDate: { type: 'string', maxLength: 20, examples: ['2001-03-21'] },
          acceptTerms: { type: 'boolean', description: 'Must be true' },
        },
      },
      response: { 200: { $ref: 'AuthResult#' }, 201: { $ref: 'AuthResult#' }, ...errors(400, 401, 409, 422, 429) },
    },
    handler: async (request, reply) => {
      const b = request.body ?? {};
      const { tenant, now } = request.lab!;
      const fields: Record<string, LocalizedText> = {};
      const fail = (field: string, id: MsgId | null) => {
        if (id && !fields[field]) fields[field] = { msg: id };
      };

      fail('firstName', checkName(b.firstName));
      // BUG-ACC-02 (1.1): the last name became optional — an empty value passes and is stored as ''.
      if (!(bug('BUG-ACC-02') && !(b.lastName ?? '').trim())) fail('lastName', checkName(b.lastName));
      fail('email', checkEmail(b.email));
      const phone = normalizePhone(b.phone);
      fail('phone', !(b.phone ?? '').trim() ? 'MSG-1' : phone ? null : 'MSG-5');
      fail('password', checkPassword(b.password));
      // BUG-ACC-07: the confirmation is never compared — the account gets the password of the first field.
      if (!bug('BUG-ACC-07')) {
        if (b.passwordConfirm !== undefined && b.passwordConfirm !== b.password) fail('passwordConfirm', 'MSG-8');
      }
      fail('birthDate', checkBirthDate(b.birthDate, now));
      if (b.acceptTerms !== true) fail('acceptTerms', 'MSG-11');

      if (Object.keys(fields).length) {
        const [first, text] = Object.entries(fields)[0];
        throw new ApiError(422, 'VALIDATION_ERROR', `Validation failed: ${Object.keys(fields).join(', ')}`, first).withText(text.msg).withFields(fields);
      }

      // ACC-3 / DATA-1: e-mail is case-insensitive. BUG-ACC-08: stored as typed and compared exactly.
      const email = bug('BUG-ACC-08') ? b.email!.trim() : b.email!.trim().toLowerCase();
      if (await app.prisma.user.findFirst({ where: emailWhere(tenant.id, email) })) throw msgError(409, 'EMAIL_TAKEN', 'MSG-4', 'email');
      if (await app.prisma.user.findFirst({ where: { tenantId: tenant.id, phone: phone! } })) throw msgError(409, 'PHONE_TAKEN', 'MSG-6', 'phone');

      const firstName = b.firstName!.trim();
      const lastName = (b.lastName ?? '').trim();
      const user = await app.prisma.user.create({
        data: {
          tenantId: tenant.id,
          email,
          firstName,
          lastName,
          name: `${firstName} ${lastName}`.trim(),
          phone,
          passwordHash: await bcrypt.hash(b.password!, 10),
          birthDate: new Date(`${b.birthDate}T00:00:00Z`),
        },
      });
      const payload: BuyerTokenPayload = { typ: 'buyer', tid: tenant.id, sub: user.id };
      // BUG-API-01: reply.send(user) without reply.code(201).
      reply.status(bug('BUG-API-01') ? 200 : 201);
      return { token: app.jwt.sign(payload, { expiresIn: BUYER_TOKEN_TTL }), user: userDto(user) };
    },
  });

  app.post<{ Body: { email?: string; phone?: string; login?: string; password: string } }>('/login', {
    config: { rateLimit: authLimit },
    schema: {
      tags: ['Auth'],
      summary: 'Log in (email or phone)',
      description:
        'ACC-10/11. `email` (or `phone` / `login`) + `password`. Wrong pair → 401 MSG-12; 5 failures in a row → 429 MSG-13 for 15 minutes. ' +
        'Test accounts of every sandbox (SRS §4): aysel@futuremart.az / Aysel2026, leyla@futuremart.az / Leyla2026, tural@futuremart.az / Tural2026, ' +
        'seller-admin texno@futuremart.az / Texno2026, support support@futuremart.az / Support2026.',
      security: TENANT_SECURITY,
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['password'],
        properties: {
          email: { type: 'string', minLength: 3, maxLength: 254, examples: ['aysel@futuremart.az'] },
          phone: { type: 'string', minLength: 3, maxLength: 40 },
          login: { type: 'string', minLength: 3, maxLength: 254, description: 'Email or phone' },
          password: { type: 'string', minLength: 1, maxLength: 128, examples: ['Aysel2026'] },
        },
      },
      response: { 200: { $ref: 'AuthResult#' }, ...errors(400, 401, 429) },
    },
    handler: async (request) => {
      const { tenant, now } = request.lab!;
      const b = request.body;
      const login = (b.login ?? b.email ?? b.phone ?? '').trim();
      if (!login) throw msgError(400, 'VALIDATION_ERROR', 'MSG-1', 'email');
      const phone = login.includes('@') ? null : normalizePhone(login);
      const user = await app.prisma.user.findFirst({ where: phone ? { tenantId: tenant.id, phone } : emailWhere(tenant.id, bug('BUG-ACC-08') ? login : login.toLowerCase()) });
      if (user?.lockedUntil && user.lockedUntil > now) throw msgError(429, 'LOGIN_LOCKED', 'MSG-13');
      // Same answer for an unknown login and a wrong password (no account enumeration).
      const ok = user ? await bcrypt.compare(b.password, user.passwordHash) : false;
      if (!user || !ok) {
        if (user) {
          const failed = user.failedLoginCount + 1;
          await app.prisma.user.update({
            where: { id: user.id },
            data: { failedLoginCount: failed >= MAX_FAILED_LOGINS ? 0 : failed, lockedUntil: failed >= MAX_FAILED_LOGINS ? new Date(now.getTime() + LOCK_MINUTES * 60_000) : null },
          });
        }
        throw msgError(401, 'INVALID_CREDENTIALS', 'MSG-12');
      }
      if (user.failedLoginCount || user.lockedUntil) await app.prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null } });
      const payload: BuyerTokenPayload = { typ: 'buyer', tid: tenant.id, sub: user.id };
      return { token: app.jwt.sign(payload, { expiresIn: BUYER_TOKEN_TTL }), user: userDto(user) };
    },
  });

  // GET /auth/me (old path) and GET /me (SRS API-15) — same handler.
  app.get('/me', meRoute(app));
}

export function meRoute(app: FastifyInstance) {
  return {
    config: { auth: true },
    schema: {
      tags: ['Auth'],
      summary: 'Current user (profile)',
      description: 'API-15. The response never contains the password or its hash (NFR-3).',
      security: BUYER_SECURITY,
      // No response schema on purpose: the serializer must not hide what the handler returns (see the M14 bug hooks).
      response: { ...errors(401, 404) },
    },
    handler: async (request: FastifyRequest) => {
      const { tenant, buyerId } = request.lab!;
      const user = await app.prisma.user.findFirst({ where: { id: buyerId!, tenantId: tenant.id } });
      if (!user) throw new ApiError(401, 'UNAUTHORIZED', 'User no longer exists (sandbox was reset?) — log in again');
      // BUG-API-05: GET /me returns the prisma row as is (passwordHash, failedLoginCount …) instead of the DTO.
      if (bug('BUG-API-05')) return { ...userDto(user), passwordHash: user.passwordHash, failedLoginCount: user.failedLoginCount, lockedUntil: user.lockedUntil };
      return userDto(user);
    },
  };
}
