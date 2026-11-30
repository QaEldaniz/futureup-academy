import bcrypt from 'bcrypt';
import type { FastifyInstance } from 'fastify';
import { userDto } from '../lib/dto.js';
import { ApiError, conflict, unprocessable } from '../lib/errors.js';
import type { BuyerTokenPayload } from '../lib/tenant.js';
import { ageInBaku, bakuDate } from '../lib/time.js';
import { BUYER_SECURITY, errors, TENANT_SECURITY } from '../schemas.js';

const BUYER_TOKEN_TTL = '7d';
const MIN_AGE = 16;

interface RegisterBody {
  name: string;
  email: string;
  phone: string;
  password: string;
  birthDate: string;
  acceptTerms: boolean;
}


export async function authRoutes(app: FastifyInstance) {
  const authLimit = { max: app.labConfig.authRateLimitMax, timeWindow: '1 minute' };

  app.post<{ Body: RegisterBody }>('/register', {
    config: { rateLimit: authLimit },
    schema: {
      tags: ['Auth'],
      summary: 'Register a buyer',
      description:
        'REQ-ACC-1…5: name 2–60 chars; unique email; phone +994 and 9 digits (spaces allowed); password 8–64 chars ' +
        'with at least one letter and one digit; age 16+; terms accepted.',
      security: TENANT_SECURITY,
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'email', 'phone', 'password', 'birthDate', 'acceptTerms'],
        properties: {
          name: { type: 'string', minLength: 2, maxLength: 60, examples: ['Aysel Məmmədova'] },
          email: { type: 'string', format: 'email', maxLength: 120, examples: ['aysel@mail.az'] },
          phone: { type: 'string', pattern: '^\\+994[ ]?\\d{2}[ ]?\\d{3}[ ]?\\d{2}[ ]?\\d{2}$', examples: ['+994 50 123 45 67'] },
          password: { type: 'string', minLength: 8, maxLength: 64, examples: ['Baku2026!'] },
          birthDate: { type: 'string', format: 'date', examples: ['2001-03-21'] },
          acceptTerms: { type: 'boolean', description: 'Must be true' },
        },
      },
      response: { 201: { $ref: 'AuthResult#' }, ...errors(400, 401, 409, 422, 429) },
    },
    handler: async (request, reply) => {
      const b = request.body;
      const { tenant } = request.lab!;
      if (!/[A-Za-zА-Яа-яƏəÖöÜüĞğİıŞşÇç]/.test(b.password) || !/\d/.test(b.password)) {
        throw unprocessable('WEAK_PASSWORD', 'Password must contain at least one letter and one digit', 'password');
      }
      if (!b.acceptTerms) throw unprocessable('TERMS_NOT_ACCEPTED', 'You must accept the terms', 'acceptTerms');
      const birth = new Date(`${b.birthDate}T00:00:00Z`);
      // Age is counted by the Baku calendar date (honours X-Test-Now on stage).
      if (b.birthDate > bakuDate(request.lab!.now)) throw unprocessable('INVALID_BIRTH_DATE', 'Birth date is in the future', 'birthDate');
      if (ageInBaku(b.birthDate, request.lab!.now) < MIN_AGE) throw unprocessable('TOO_YOUNG', `You must be at least ${MIN_AGE} years old`, 'birthDate');

      const email = b.email.trim().toLowerCase();
      const exists = await app.prisma.user.findUnique({ where: { tenantId_email: { tenantId: tenant.id, email } } });
      if (exists) throw conflict('EMAIL_TAKEN', 'This email is already registered', 'email');

      const user = await app.prisma.user.create({
        data: {
          tenantId: tenant.id,
          email,
          name: b.name.trim(),
          phone: b.phone.replace(/\s+/g, ''),
          passwordHash: await bcrypt.hash(b.password, 10),
          birthDate: birth,
        },
      });
      const payload: BuyerTokenPayload = { typ: 'buyer', tid: tenant.id, sub: user.id };
      reply.status(201);
      return { token: app.jwt.sign(payload, { expiresIn: BUYER_TOKEN_TTL }), user: userDto(user) };
    },
  });

  app.post<{ Body: { email: string; password: string } }>('/login', {
    config: { rateLimit: authLimit },
    schema: {
      tags: ['Auth'],
      summary: 'Log in',
      description: 'Test buyers of every sandbox (SRS §4): aysel@futuremart.az / Aysel2026, leyla@futuremart.az / Leyla2026, tural@futuremart.az / Tural2026',
      security: TENANT_SECURITY,
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', minLength: 3, maxLength: 120, examples: ['aysel@futuremart.az'] },
          password: { type: 'string', minLength: 1, maxLength: 128, examples: ['Aysel2026'] },
        },
      },
      response: { 200: { $ref: 'AuthResult#' }, ...errors(400, 401, 429) },
    },
    handler: async (request) => {
      const { tenant } = request.lab!;
      const email = request.body.email.trim().toLowerCase();
      const user = await app.prisma.user.findUnique({ where: { tenantId_email: { tenantId: tenant.id, email } } });
      // Same answer for unknown email and wrong password (no account enumeration).
      const ok = user ? await bcrypt.compare(request.body.password, user.passwordHash) : false;
      if (!user || !ok) throw new ApiError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
      const payload: BuyerTokenPayload = { typ: 'buyer', tid: tenant.id, sub: user.id };
      return { token: app.jwt.sign(payload, { expiresIn: BUYER_TOKEN_TTL }), user: userDto(user) };
    },
  });

  app.get('/me', {
    config: { auth: true },
    schema: {
      tags: ['Auth'],
      summary: 'Current buyer',
      security: BUYER_SECURITY,
      response: { 200: { $ref: 'User#' }, ...errors(401, 404) },
    },
    handler: async (request) => {
      const { tenant, buyerId } = request.lab!;
      const user = await app.prisma.user.findFirst({ where: { id: buyerId!, tenantId: tenant.id } });
      if (!user) throw new ApiError(401, 'UNAUTHORIZED', 'Buyer no longer exists (sandbox was reset?) — log in again');
      return userDto(user);
    },
  });
}
