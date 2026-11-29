import bcrypt from 'bcrypt';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, buildTestApp, resetDb, createAdmin, createTeacher, webLogin, bearer, PASSWORD } from './helpers';
import { loginAttempts } from '../src/routes/auth.routes.js';

// Review-9: admin-set password / deactivation of teachers and parents ends their sessions.

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); loginAttempts.reset(); });

const live = (userId: string) => app.prisma.refreshToken.count({ where: { userId, revokedAt: null } });

async function parent() {
  return app.prisma.parent.create({
    data: { email: `p-${Date.now()}@test.local`, password: await bcrypt.hash(PASSWORD, 4), nameAz: 'P', nameRu: 'P', nameEn: 'P', emailVerified: true },
  });
}

describe.each([
  ['teacher', '/api/admin/teachers', async () => { const t = await createTeacher(app.prisma); return { id: t.id, email: t.email! }; }],
  ['parent', '/api/admin/parents', async () => { const p = await parent(); return { id: p.id, email: p.email }; }],
] as const)('%s', (_kind, base, make) => {
  it('admin sets a password → all sessions revoked', async () => {
    const admin = await createAdmin(app.prisma);
    const u = await make();
    await webLogin(app, u.email);
    expect(await live(u.id)).toBe(1);
    const res = await app.inject({ method: 'PUT', url: `${base}/${u.id}`, headers: bearer(app, admin.id, 'admin', 'ADMIN'), payload: { password: 'Temp12345' } });
    expect(res.statusCode).toBe(200);
    expect(await live(u.id)).toBe(0);
  });

  it('deactivation → revoked; a plain edit keeps the session', async () => {
    const admin = await createAdmin(app.prisma);
    const u = await make();
    await webLogin(app, u.email);
    const h = bearer(app, admin.id, 'admin', 'ADMIN');
    await app.inject({ method: 'PUT', url: `${base}/${u.id}`, headers: h, payload: { nameAz: 'Yeni' } });
    expect(await live(u.id)).toBe(1);
    await app.inject({ method: 'PUT', url: `${base}/${u.id}`, headers: h, payload: { isActive: false } });
    expect(await live(u.id)).toBe(0);
  });
});
