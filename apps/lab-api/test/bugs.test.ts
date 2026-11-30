import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { districtId, headers, json, loginAs, makeApp, newTenant, nextSlot, TEST_CARD, type Session } from './helpers';

/**
 * The 5 hooks of catalog.sample.yaml (same ids and steps as the course catalog): each bug is checked ON
 * (its release on stage) and OFF (fixed release / prod / teacher override) — correct behaviour is the default.
 */
let app: FastifyInstance;
beforeAll(async () => {
  app = await makeApp();
});
afterAll(async () => {
  await app.close();
});

async function disable(t: Session, ids: string[]) {
  const res = await app.inject({ method: 'PATCH', url: '/api/lab/tenant', headers: { 'x-lab-tenant': t.tenantToken }, payload: { bugOverrides: { disable: ids } } });
  expect(res.statusCode).toBe(200);
}

async function prices(t: Session, query: string) {
  const res = await app.inject({ method: 'GET', url: `/api/lab/products?${query}`, headers: { 'x-lab-tenant': t.tenantToken } });
  expect(res.statusCode).toBe(200);
  return json(res).items.map((p: { price: string; sku: string }) => [p.sku, p.price]) as Array<[string, string]>;
}

describe('BUG-CAT-02: price filter «до 10» shows 10,50 ₼', () => {
  it('stage 1.0: FM-1018 (10.50) is listed (bug on)', async () => {
    const t = await newTenant(app, { release: '1.0' });
    const ps = await prices(t, 'category=home&priceMax=10&limit=100');
    expect(ps).toContainEqual(['FM-1018', '10.50']);
  });
  it('teacher override disables it → upper bound is exact and inclusive', async () => {
    const t = await newTenant(app, { release: '1.0' });
    await disable(t, ['BUG-CAT-02']);
    const ps = await prices(t, 'category=home&priceMax=10&limit=100');
    expect(ps.map(([sku]) => sku)).not.toContain('FM-1018');
    expect(ps.every(([, p]) => Number(p) <= 10)).toBe(true);
  });
});

describe('BUG-CAT-07: cheapest first sorts prices as strings', () => {
  const q = 'category=grocery&district=nasimi,binagadi,khatai,narimanov&sort=price_asc';
  it('stage 1.0: 18.00 → 2.35 → 21.00 → 4.85 → 6.40 → 7.35 (bug on)', async () => {
    const t = await newTenant(app, { release: '1.0' });
    expect((await prices(t, q)).map(([, p]) => p)).toEqual(['18.00', '2.35', '21.00', '4.85', '6.40', '7.35']);
  });
  it('prod (2★ does not survive prod): numeric order', async () => {
    const t = await newTenant(app, { release: '1.0', environment: 'prod' });
    expect((await prices(t, q)).map(([, p]) => p)).toEqual(['2.35', '4.85', '6.40', '7.35', '18.00', '21.00']);
  });
});

describe('BUG-CART-05: free delivery threshold before the discount', () => {
  // FM-1001 24.90 + FM-1002 6.40 = 31.30; FIRST10 −3.13 → 28.17 < 30 → zone A base 3.00
  async function quote(environment: 'stage' | 'prod') {
    const t = await newTenant(app, { release: '1.0', environment });
    const a = await loginAs(app, t, 'aysel');
    const h = headers(a);
    await app.inject({ method: 'POST', url: '/api/lab/cart/items', headers: h, payload: { productId: 'FM-1001' } });
    await app.inject({ method: 'POST', url: '/api/lab/cart/items', headers: h, payload: { productId: 'FM-1002' } });
    const p = await app.inject({ method: 'POST', url: '/api/lab/cart/promo', headers: h, payload: { code: 'FIRST10' } });
    expect(json(p)).toMatchObject({ subtotal: '31.30', discount: '3.13', total: '28.17' });
    const res = await app.inject({ method: 'POST', url: '/api/lab/delivery/quote', headers: h, payload: { districtId: await districtId(app, a, 'nasimi') } });
    return json(res);
  }
  it('stage: delivery 0.00 (bug on)', async () => {
    expect(await quote('stage')).toMatchObject({ fee: '0.00', isFree: true });
  });
  it('prod: delivery 3.00', async () => {
    expect(await quote('prod')).toMatchObject({ fee: '3.00', isFree: false, zone: 'A' });
  });
});

describe('BUG-CART-07: FIRST10 for Leyla, who already has a delivered order', () => {
  for (const [release, expected] of [
    ['1.0', 'PROMO_FIRST_ORDER_ONLY'],
    ['1.1', 'ACCEPTED'],
  ] as const) {
    it(`release ${release}: ${expected}`, async () => {
      const t = await newTenant(app, { release });
      const leyla = await loginAs(app, t, 'leyla');
      await app.inject({ method: 'POST', url: '/api/lab/cart/items', headers: headers(leyla), payload: { productId: 'FM-1015' } });
      const res = await app.inject({ method: 'POST', url: '/api/lab/cart/promo', headers: headers(leyla), payload: { code: 'FIRST10' } });
      if (expected === 'ACCEPTED') {
        expect(res.statusCode).toBe(200);
        expect(json(res).discount).toBe('2.10');
      } else {
        expect(res.statusCode).toBe(422);
        expect(json(res).error.code).toBe(expected);
      }
    });
  }
});

describe('BUG-ORD-01: the buyer cancels an order that is out for delivery', () => {
  async function cancelDelivering(t: Session) {
    const a = await loginAs(app, t, 'aysel');
    const h = headers(a);
    await app.inject({ method: 'POST', url: '/api/lab/cart/items', headers: h, payload: { productId: 'FM-1001', quantity: 2 } });
    const order = json(
      await app.inject({
        method: 'POST',
        url: '/api/lab/orders',
        headers: h,
        payload: { districtId: await districtId(app, a), street: 'Nizami küç. 10', slot: nextSlot(), card: TEST_CARD },
      }),
    );
    await app.inject({ method: 'POST', url: `/api/lab/orders/${order.id}/advance`, headers: h });
    const adv = await app.inject({ method: 'POST', url: `/api/lab/orders/${order.id}/advance`, headers: h });
    expect(json(adv).status).toBe('delivering');
    return app.inject({ method: 'POST', url: `/api/lab/orders/${order.id}/cancel`, headers: h });
  }
  it('stage 1.0: cancelled (bug on)', async () => {
    const res = await cancelDelivering(await newTenant(app, { release: '1.0' }));
    expect(res.statusCode).toBe(200);
    expect(json(res).status).toBe('cancelled');
  });
  it('prod: 409 ORDER_NOT_CANCELLABLE', async () => {
    const res = await cancelDelivering(await newTenant(app, { release: '1.0', environment: 'prod' }));
    expect(res.statusCode).toBe(409);
    expect(json(res).error.code).toBe('ORDER_NOT_CANCELLABLE');
  });
});

describe('environment by host', () => {
  it('lab.futureup.az is prod even for a stage tenant', async () => {
    const appWithHosts = await makeApp({ envByHost: new Map([['lab.futureup.az', 'prod']]) });
    try {
      const t = await newTenant(appWithHosts, { release: '1.1' });
      const res = await appWithHosts.inject({ method: 'GET', url: '/api/lab/tenant', headers: { 'x-lab-tenant': t.tenantToken, host: 'lab.futureup.az' } });
      expect(json(res)).toMatchObject({ environment: 'stage', effectiveEnvironment: 'prod' });
    } finally {
      await appWithHosts.close();
    }
  });
});
