import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, buildTestApp, resetDb, createAdmin, bearer } from './helpers';
import { APP_CONFIG_DEFAULTS, resolveAppConfig } from '../src/routes/app-config.routes.js';

// M1-08: GET /api/app/config + the public settings endpoint stays clean.

let app: App;
beforeAll(async () => { app = await buildTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); });

const getConfig = () => app.inject({ method: 'GET', url: '/api/app/config' });

describe('GET /api/app/config', () => {
  it('public, returns the code defaults when nothing is stored', async () => {
    const res = await getConfig();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ success: true, data: APP_CONFIG_DEFAULTS });
    expect(res.headers['cache-control']).toBe('public, max-age=300');
  });

  it('a stored app.config (no app release) → the next GET reflects it', async () => {
    const value = JSON.stringify({
      minVersion: '1.2.0', latestVersion: '1.3.1',
      storeUrls: { ios: 'https://apps.apple.com/app/id123', android: 'https://play.google.com/store/apps/details?id=az.futureup.app' },
      features: { aiTutor: true, leagues: false },
    });
    // stored by the dedicated admin mobile-config endpoint; here seeded directly
    await app.prisma.siteSetting.create({ data: { key: 'app.config', value } });
    const d = (await getConfig()).json().data;
    expect(d).toEqual({
      minVersion: '1.2.0', latestVersion: '1.3.1',
      storeUrls: { ios: 'https://apps.apple.com/app/id123', android: 'https://play.google.com/store/apps/details?id=az.futureup.app' },
      features: { ...APP_CONFIG_DEFAULTS.features, aiTutor: true, leagues: false },
    });
  });

  it('invalid values are ignored field by field; broken JSON → defaults', () => {
    const cfg = resolveAppConfig(JSON.stringify({
      minVersion: 'v2', latestVersion: 5, storeUrls: { ios: 'http://insecure', android: 'javascript:alert(1)' },
      features: { ok: true, bad: 'yes', 'no spaces': true }, secret: 'x',
    }));
    expect(cfg).toEqual({ ...APP_CONFIG_DEFAULTS, features: { ...APP_CONFIG_DEFAULTS.features, ok: true } });
    expect(resolveAppConfig('{not json')).toEqual(APP_CONFIG_DEFAULTS);
    expect(resolveAppConfig('[1,2]')).toEqual(APP_CONFIG_DEFAULTS);
  });

  it('latestVersion is raised to minVersion when lower', () => {
    expect(resolveAppConfig(JSON.stringify({ minVersion: '2.0.0', latestVersion: '1.9.9' })).latestVersion).toBe('2.0.0');
  });
});

describe('public GET /api/settings', () => {
  it('still hides _private.* keys and returns only stored non-private keys', async () => {
    await app.prisma.siteSetting.createMany({
      data: [
        { key: 'site.phone', value: '+994' },
        { key: '_private.ai_topics', value: 'quotes of students' },
        { key: 'app.config', value: JSON.stringify({ minVersion: '1.0.0' }) },
      ],
    });
    const res = await app.inject({ method: 'GET', url: '/api/settings' });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({ 'site.phone': '+994', 'app.config': JSON.stringify({ minVersion: '1.0.0' }) });
  });

  it('Review-15: the generic settings PUT refuses app.config (400 USE_ADMIN_MOBILE_CONFIG), other keys still work', async () => {
    const admin = await createAdmin(app.prisma);
    const editor = await createAdmin(app.prisma, { role: 'EDITOR' });
    for (const u of [admin, editor]) {
      const res = await app.inject({
        method: 'PUT', url: '/api/admin/settings', headers: bearer(app, u.id, 'admin', u.role),
        payload: { 'app.config': JSON.stringify({ minVersion: '9.9.9' }), 'site.phone': '+1' },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe('USE_ADMIN_MOBILE_CONFIG');
    }
    expect(await app.prisma.siteSetting.count()).toBe(0);
    expect((await getConfig()).json().data.minVersion).toBe('1.0.0');
    const ok = await app.inject({ method: 'PUT', url: '/api/admin/settings', headers: bearer(app, admin.id, 'admin', 'ADMIN'), payload: { 'site.phone': '+1' } });
    expect(ok.statusCode).toBe(200);
  });

  it('PUT cannot write _private.* keys; 401 without auth', async () => {
    const admin = await createAdmin(app.prisma);
    const res = await app.inject({ method: 'PUT', url: '/api/admin/settings', headers: bearer(app, admin.id, 'admin', 'ADMIN'), payload: { '_private.x': 'y' } });
    expect(res.statusCode).toBe(400);
    expect(await app.prisma.siteSetting.count({ where: { key: '_private.x' } })).toBe(0);
    expect((await app.inject({ method: 'PUT', url: '/api/admin/settings', payload: { 'app.config': '{}' } })).statusCode).toBe(401);
  });
});
