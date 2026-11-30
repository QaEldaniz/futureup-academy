import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { buildApp } from '../src/app.js';
import type { LabConfig } from '../src/config.js';
import { createPrisma, type PrismaClient } from '../src/db.js';
import { testDatabaseUrl } from './db-url';

let prisma: PrismaClient | null = null;

export function testPrisma(): PrismaClient {
  prisma ??= createPrisma(testDatabaseUrl());
  return prisma;
}

export async function makeApp(config: Partial<LabConfig> = {}): Promise<FastifyInstance> {
  return buildApp({
    prisma: testPrisma(),
    logger: false,
    config: { rateLimitMax: 10_000, authRateLimitMax: 10_000, seedRateLimitMax: 10_000, ...config },
  });
}

export interface Session {
  tenantId: string;
  tenantToken: string;
  buyerToken?: string;
}

export function json<T = any>(res: LightMyRequestResponse): T {
  return JSON.parse(res.body) as T;
}

/** Creates a dev tenant (seeded shop). */
export async function newTenant(app: FastifyInstance, body: Record<string, unknown> = {}): Promise<Session> {
  const res = await app.inject({ method: 'POST', url: '/api/lab/tenants/dev', payload: { seed: 42, ...body } });
  if (res.statusCode !== 201) throw new Error(`tenant create failed: ${res.statusCode} ${res.body}`);
  const b = json(res);
  return { tenantId: b.tenant.id, tenantToken: b.tenantToken };
}

let counter = 0;
export async function register(app: FastifyInstance, s: Session, overrides: Record<string, unknown> = {}): Promise<Session> {
  counter++;
  const res = await app.inject({
    method: 'POST',
    url: '/api/lab/auth/register',
    headers: { 'x-lab-tenant': s.tenantToken },
    payload: {
      name: 'Test Buyer',
      email: `buyer${counter}_${Date.now()}@mail.az`,
      phone: '+994 50 123 45 67',
      password: 'Baku2026pass',
      birthDate: '2000-05-10',
      acceptTerms: true,
      ...overrides,
    },
  });
  if (res.statusCode !== 201) throw new Error(`register failed: ${res.statusCode} ${res.body}`);
  return { ...s, buyerToken: json(res).token };
}

/** Fixed "now" for business rules in tests (SRS §4 X-Test-Now; honoured on stage). BAKU5 is valid then. */
export const TEST_NOW = '2026-12-01T09:00:00+04:00';

export function headers(s: Session, buyer = true, now: string | null = TEST_NOW): Record<string, string> {
  const h: Record<string, string> = { 'x-lab-tenant': s.tenantToken };
  if (buyer && s.buyerToken) h.authorization = `Bearer ${s.buyerToken}`;
  if (now) h['x-test-now'] = now;
  return h;
}

/** A bookable slot relative to TEST_NOW: tomorrow 10:00–12:00. */
export function nextSlot() {
  return { date: '2026-12-02', window: '10:00-12:00' };
}

/** Logs in one of the seeded test accounts (SRS §4). */
export async function loginAs(app: FastifyInstance, s: Session, who: 'aysel' | 'leyla' | 'tural'): Promise<Session> {
  const acc = { aysel: ['aysel@futuremart.az', 'Aysel2026'], leyla: ['leyla@futuremart.az', 'Leyla2026'], tural: ['tural@futuremart.az', 'Tural2026'] }[who];
  const res = await app.inject({ method: 'POST', url: '/api/lab/auth/login', headers: { 'x-lab-tenant': s.tenantToken }, payload: { email: acc[0], password: acc[1] } });
  if (res.statusCode !== 200) throw new Error(`login failed: ${res.statusCode} ${res.body}`);
  return { ...s, buyerToken: json(res).token };
}

export async function districtId(app: FastifyInstance, s: Session, code = 'nasimi'): Promise<string> {
  const res = await app.inject({ method: 'GET', url: '/api/lab/delivery/districts', headers: headers(s) });
  return json<Array<{ id: string; code: string }>>(res).find((d) => d.code === code)!.id;
}

export const TEST_CARD = { number: '4111 1111 1111 1111', expiry: '12/30', cvv: '123', holder: 'TEST BUYER' };
