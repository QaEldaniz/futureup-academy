import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { districtId, headers, json, makeApp, newTenant, nextSlot, register, TEST_CARD, testPrisma } from './helpers';

let app: FastifyInstance;
beforeAll(async () => {
  app = await makeApp();
});
afterAll(async () => {
  await app.close();
});

async function placeOrder(s: Awaited<ReturnType<typeof register>>) {
  const h = headers(s);
  await app.inject({ method: 'POST', url: '/api/lab/cart/items', headers: h, payload: { productId: 'FM-1001' } });
  const res = await app.inject({
    method: 'POST',
    url: '/api/lab/orders',
    headers: h,
    payload: { districtId: await districtId(app, s), street: 'Nizami küç. 10', slot: nextSlot(), card: TEST_CARD },
  });
  expect(res.statusCode).toBe(201);
  return json(res);
}

describe('tenant isolation', () => {
  it("tenant A cannot read B's order (404, not 403)", async () => {
    const a = await register(app, await newTenant(app));
    const b = await register(app, await newTenant(app));
    const orderB = await placeOrder(b);

    const byId = await app.inject({ method: 'GET', url: `/api/lab/orders/${orderB.id}`, headers: headers(a) });
    expect(byId.statusCode).toBe(404);
    expect(json(byId).error.code).toBe('NOT_FOUND');
    const cancel = await app.inject({ method: 'POST', url: `/api/lab/orders/${orderB.id}/cancel`, headers: headers(a) });
    expect(cancel.statusCode).toBe(404);
    // B's order is untouched
    const own = await app.inject({ method: 'GET', url: `/api/lab/orders/${orderB.id}`, headers: headers(b) });
    expect(json(own).status).toBe('paid');
  });

  it('another buyer of the same tenant cannot read the order either', async () => {
    const t = await newTenant(app);
    const b1 = await register(app, t);
    const b2 = await register(app, t);
    const order = await placeOrder(b1);
    const res = await app.inject({ method: 'GET', url: `/api/lab/orders/${order.number}`, headers: headers(b2) });
    expect(res.statusCode).toBe(404);
  });

  it('rejects a buyer token mixed with a foreign tenant token', async () => {
    const a = await register(app, await newTenant(app));
    const b = await newTenant(app);
    const res = await app.inject({
      method: 'GET',
      url: '/api/lab/cart',
      headers: { authorization: `Bearer ${a.buyerToken}`, 'x-lab-tenant': b.tenantToken },
    });
    expect(res.statusCode).toBe(403);
    expect(json(res).error.code).toBe('TENANT_MISMATCH');
  });

  it('requires a tenant', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/lab/products' });
    expect(res.statusCode).toBe(401);
    expect(json(res).error.code).toBe('TENANT_REQUIRED');
  });

  it('same seed → same shop (deterministic generator)', async () => {
    const a = await newTenant(app, { seed: 777 });
    const b = await newTenant(app, { seed: 777 });
    const pa = json(await app.inject({ method: 'GET', url: '/api/lab/products?sort=price_desc&limit=50', headers: headers(a) }));
    const pb = json(await app.inject({ method: 'GET', url: '/api/lab/products?sort=price_desc&limit=50', headers: headers(b) }));
    const strip = (x: any) => x.items.map((p: any) => [p.sku, p.name, p.price, p.stock, p.seller.name]);
    expect(pa.total).toBe(300);
    expect(strip(pa)).toEqual(strip(pb));
  });
});

describe('reset', () => {
  it('wipes buyers and orders, re-seeds the same shop, invalidates old buyer tokens', async () => {
    const s = await register(app, await newTenant(app));
    await placeOrder(s);
    const before = json(await app.inject({ method: 'GET', url: '/api/lab/products/FM-1001', headers: headers(s) }));

    const started = Date.now();
    const res = await app.inject({ method: 'POST', url: '/api/lab/reset', headers: headers(s, false) });
    expect(res.statusCode).toBe(200);
    expect(json(res)).toMatchObject({ ok: true, products: 300 });
    expect(Date.now() - started).toBeLessThan(2000);

    const db = testPrisma();
    expect(await db.order.count({ where: { tenantId: s.tenantId } })).toBe(2); // Leyla's seeded orders only
    expect(await db.user.count({ where: { tenantId: s.tenantId } })).toBe(3); // Aysel, Leyla, Tural

    const after = json(await app.inject({ method: 'GET', url: '/api/lab/products/FM-1001', headers: headers(s, false) }));
    expect(after).toMatchObject({ sku: before.sku, price: before.price, name: before.name, stock: before.stock + 1 });

    const cart = await app.inject({ method: 'GET', url: '/api/lab/cart', headers: headers(s) });
    expect(cart.statusCode).toBe(401);
    expect(json(cart).error.code).toBe('SESSION_EXPIRED');

    // test accounts work after reset
    const login = await app.inject({
      method: 'POST',
      url: '/api/lab/auth/login',
      headers: headers(s, false),
      payload: { email: 'aysel@futuremart.az', password: 'Aysel2026' },
    });
    expect(login.statusCode).toBe(200);
  });
});

describe('request id + logs (M15)', () => {
  it('every response has X-Request-Id, the log is searchable by it and secrets are masked', async () => {
    const s = await newTenant(app);
    const res = await app.inject({
      method: 'POST',
      url: '/api/lab/auth/login',
      headers: headers(s, false),
      payload: { email: 'aysel@futuremart.az', password: 'wrong-password' },
    });
    expect(res.statusCode).toBe(401);
    const rid = res.headers['x-request-id'] as string;
    expect(rid).toMatch(/^req_[0-9a-f]{16}$/);
    expect(json(res).requestId).toBe(rid);

    const logs = await app.inject({ method: 'GET', url: `/api/lab/logs?requestId=${rid}`, headers: headers(s, false) });
    expect(logs.statusCode).toBe(200);
    const [entry] = json(logs);
    expect(entry).toMatchObject({ requestId: rid, method: 'POST', path: '/api/lab/auth/login', status: 401, errorCode: 'INVALID_CREDENTIALS' });
    expect(entry.body).toContain('aysel@futuremart.az');
    expect(entry.body).not.toContain('wrong-password');
    expect(entry.body).toContain('***');
  });

  it("another tenant cannot see the log entry", async () => {
    const a = await newTenant(app);
    const b = await newTenant(app);
    const res = await app.inject({ method: 'GET', url: '/api/lab/products?limit=1', headers: headers(a, false) });
    const rid = res.headers['x-request-id'] as string;
    const other = await app.inject({ method: 'GET', url: `/api/lab/logs?requestId=${rid}`, headers: headers(b, false) });
    expect(other.statusCode).toBe(404);
    const mine = await app.inject({ method: 'GET', url: `/api/lab/logs?requestId=${rid}`, headers: headers(a, false) });
    expect(json(mine)[0]).toMatchObject({ status: 200, path: '/api/lab/products?limit=1' });
  });

  it('masks card numbers in logged checkout bodies', async () => {
    const s = await register(app, await newTenant(app));
    const h = headers(s);
    await app.inject({ method: 'POST', url: '/api/lab/cart/items', headers: h, payload: { productId: 'FM-1001' } });
    const res = await app.inject({
      method: 'POST',
      url: '/api/lab/orders',
      headers: h,
      payload: { districtId: await districtId(app, s), street: 'Nizami küç. 10', slot: nextSlot(), card: TEST_CARD },
    });
    const [entry] = json(await app.inject({ method: 'GET', url: `/api/lab/logs?requestId=${res.headers['x-request-id']}`, headers: h }));
    expect(entry.body).toContain('**** 1111');
    expect(entry.body).not.toContain('4111 1111 1111 1111');
    expect(entry.body).not.toContain('"123"');
  });
});
