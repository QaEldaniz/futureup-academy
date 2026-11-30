import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { courier, createOrder, DECLINED_CARD, districtId, headers, json, loginAs, makeApp, newTenant, nextSlot, pay, register, TEST_CARD, testPrisma, type Session } from './helpers';

let app: FastifyInstance;
beforeAll(async () => {
  app = await makeApp();
});
afterAll(async () => {
  await app.close();
});

/** Release 1.1 has no bugs that touch these flows except BUG-CART-07; tests of correct behaviour disable all bugs. */
async function cleanTenant(release = '1.0') {
  const t = await newTenant(app, { release });
  const ids = app.bugs.catalog.bugs.map((b) => b.id);
  await app.inject({ method: 'PATCH', url: '/api/lab/tenant', headers: { 'x-lab-tenant': t.tenantToken }, payload: { bugOverrides: { disable: ids } } });
  return t;
}

async function add(s: Session, sku: string, quantity = 1) {
  const res = await app.inject({ method: 'POST', url: '/api/lab/cart/items', headers: headers(s), payload: { productId: sku, quantity } });
  expect(res.statusCode).toBe(200);
  return json(res);
}

describe('happy path: register → cart → promo → checkout → order', () => {
  it('SRS control example 1: 2 × FM-1001 + FIRST10, Nəsimi → 44.82; state verified with GET after each mutation', async () => {
    const s = await register(app, await cleanTenant());
    const h = headers(s);

    const card = await app.inject({ method: 'GET', url: '/api/lab/products/FM-1001?lang=ru', headers: h });
    expect(card.statusCode).toBe(200);
    const product = json(card);
    expect(product).toMatchObject({ sku: 'FM-1001', price: '24.90', currency: 'AZN', inStock: true, stock: 12, seller: { name: 'Şirvan Çini', district: 'Насими' } });
    expect(product.name).toContain('Армуду');

    expect(await add(s, 'FM-1001', 2)).toMatchObject({ subtotal: '49.80', discount: '0.00', total: '49.80', itemsCount: 2 });

    let res = await app.inject({ method: 'POST', url: '/api/lab/cart/promo', headers: h, payload: { code: ' first10 ' } });
    expect(res.statusCode).toBe(200);
    expect(json(res)).toMatchObject({ promo: { code: 'FIRST10', type: 'percent', value: 10 }, subtotal: '49.80', discount: '4.98', total: '44.82' });
    res = await app.inject({ method: 'GET', url: '/api/lab/cart', headers: h });
    expect(json(res)).toMatchObject({ discount: '4.98', total: '44.82', warnings: [] });

    const dist = await districtId(app, s, 'nasimi');
    res = await app.inject({ method: 'POST', url: '/api/lab/delivery/quote', headers: h, payload: { districtId: dist } });
    expect(json(res)).toMatchObject({ zone: 'A', baseFee: '0.00', weightFee: '0.00', fee: '0.00', isFree: true, deliverable: true, weightKg: 3.6 });

    res = await createOrder(app, s, { districtId: dist, street: 'Nizami küç. 10', apartment: '5', slot: nextSlot() });
    expect(res.statusCode).toBe(201);
    const created = json(res);
    expect(created).toMatchObject({ number: 'FM-20261201-0001', status: 'created', total: '44.82', payment: null, payUntil: '2026-12-01T09:15:00+04:00' });
    expect(json(await app.inject({ method: 'GET', url: '/api/lab/products/FM-1001', headers: h })).stock).toBe(10); // reserved (ORD-7)
    res = await pay(app, s, created.id);
    expect(res.statusCode).toBe(200);
    const order = json(res);
    expect(order).toMatchObject({
      number: 'FM-20261201-0001',
      status: 'paid',
      subtotal: '49.80',
      discount: '4.98',
      deliveryFee: '0.00',
      total: '44.82',
      promoCode: 'FIRST10',
      district: { zone: 'A' },
      payment: { method: 'card', status: 'succeeded', amount: '44.82', cardLast4: '1111' },
    });
    expect(order.items).toEqual([expect.objectContaining({ sku: 'FM-1001', quantity: 2, unitPrice: '24.90', lineTotal: '49.80' })]);
    expect(order.history.map((x: { from: string; to: string; actor: string }) => [x.from, x.to, x.actor])).toEqual([['created', 'paid', 'gateway']]);

    res = await app.inject({ method: 'GET', url: '/api/lab/orders', headers: h });
    expect(json(res)).toMatchObject({ total: 1, limit: 10, items: [{ id: order.id, number: 'FM-20261201-0001', status: 'paid', total: '44.82', itemsCount: 2 }] });
    res = await app.inject({ method: 'GET', url: '/api/lab/orders/FM-20261201-0001', headers: h });
    expect(json(res).id).toBe(order.id);
    res = await app.inject({ method: 'GET', url: '/api/lab/cart', headers: h });
    expect(json(res)).toMatchObject({ items: [], promo: null, subtotal: '0.00' });
    res = await app.inject({ method: 'GET', url: '/api/lab/products/FM-1001', headers: h });
    expect(json(res).stock).toBe(10);
    expect(await testPrisma().promoRedemption.count({ where: { tenantId: s.tenantId, orderId: order.id } })).toBe(1);

    // FIRST10 once per buyer (PROMO_USER_LIMIT)
    await add(s, 'FM-1001', 1);
    res = await app.inject({ method: 'POST', url: '/api/lab/cart/promo', headers: h, payload: { code: 'FIRST10' } });
    expect(res.statusCode).toBe(422);
    expect(json(res).error).toMatchObject({ code: 'PROMO_USER_LIMIT', field: 'code', fields: { code: expect.any(String) }, requestId: res.headers['x-request-id'] });
  });

  it('SRS control examples 3, 4, 6, 8: weight surcharge, rounding half-up, max discount, zone B', async () => {
    const quote = async (s: Session, district: string) =>
      json(await app.inject({ method: 'POST', url: '/api/lab/delivery/quote', headers: headers(s), payload: { districtId: await districtId(app, s, district) } }));
    const t = await cleanTenant();

    // 3: 6 × FM-1009 (9.90, 5 kg) → 59.40, 30.000 kg allowed, base 0, surcharge 5.00
    const s3 = await register(app, t);
    expect(await add(s3, 'FM-1009', 6)).toMatchObject({ subtotal: '59.40', weightKg: 30 });
    expect(await quote(s3, 'yasamal')).toMatchObject({ deliverable: true, baseFee: '0.00', weightFee: '5.00', fee: '5.00' });

    // 4: FM-1011 + FM-1002 + FM-1016 + FIRST10 → 23.25, discount 2.325 → 2.33, 20.92 < 30 → 3.00
    const s4 = await register(app, t);
    await add(s4, 'FM-1011');
    await add(s4, 'FM-1002');
    await add(s4, 'FM-1016');
    const c4 = json(await app.inject({ method: 'POST', url: '/api/lab/cart/promo', headers: headers(s4), payload: { code: 'FIRST10' } }));
    expect(c4).toMatchObject({ subtotal: '23.25', discount: '2.33', total: '20.92' });
    expect(await quote(s4, 'sabail')).toMatchObject({ fee: '3.00' });

    // 6: FM-1005 (389.00) + FIRST10 → max 15.00; 9.5 kg → surcharge 2.00
    const s6 = await register(app, t);
    await add(s6, 'FM-1005');
    const c6 = json(await app.inject({ method: 'POST', url: '/api/lab/cart/promo', headers: headers(s6), payload: { code: 'FIRST10' } }));
    expect(c6).toMatchObject({ discount: '15.00', total: '374.00' });
    expect(await quote(s6, 'sabail')).toMatchObject({ baseFee: '0.00', weightFee: '2.00', fee: '2.00' });

    // 8: 2 × FM-1002 → 12.80, Binəqədi (B) → 4.00
    const s8 = await register(app, t);
    await add(s8, 'FM-1002', 2);
    expect(await quote(s8, 'binagadi')).toMatchObject({ zone: 'B', fee: '4.00' });
  });

  it('cancels a paid order: refund, stock back, promo usage returned, history', async () => {
    const s = await register(app, await cleanTenant());
    const h = headers(s);
    await add(s, 'FM-1013', 2);
    let res = await app.inject({ method: 'POST', url: '/api/lab/cart/promo', headers: h, payload: { code: 'BAKU5' } });
    expect(res.statusCode).toBe(200);
    res = await createOrder(app, s, await courier(app, s, 'garadagh', { street: 'Ələt qəs.' }));
    const order = json(await pay(app, s, json(res).id));
    // zone C: base 6.00 always (DLV-8)
    expect(order).toMatchObject({ subtotal: '40.00', discount: '5.00', deliveryFee: '6.00', total: '41.00' });
    const db = testPrisma();
    expect((await db.promoCode.findFirst({ where: { tenantId: s.tenantId, code: 'BAKU5' } }))!.usedCount).toBe(100);

    res = await app.inject({ method: 'POST', url: `/api/lab/orders/${order.id}/cancel`, headers: h, payload: { reason: 'передумал' } });
    expect(res.statusCode).toBe(200);
    expect(json(res)).toMatchObject({ status: 'cancelled', payment: { status: 'refunded' }, refunds: [{ amount: '41.00' }] });
    res = await app.inject({ method: 'GET', url: `/api/lab/orders/${order.id}`, headers: h });
    expect(json(res).history.at(-1)).toMatchObject({ from: 'paid', to: 'cancelled', reason: 'передумал' });
    expect(json(await app.inject({ method: 'GET', url: '/api/lab/products/FM-1013', headers: h })).stock).toBe(15);
    expect((await db.promoCode.findFirst({ where: { tenantId: s.tenantId, code: 'BAKU5' } }))!.usedCount).toBe(99);

    res = await app.inject({ method: 'POST', url: `/api/lab/orders/${order.id}/cancel`, headers: h });
    expect(res.statusCode).toBe(409);
    expect(json(res).error.code).toBe('ORDER_NOT_CANCELLABLE');
  });

  it('declined card keeps the order created; another card pays it; unpaid orders expire after 15 minutes (ORD-8, ORD-15)', async () => {
    const s = await register(app, await cleanTenant());
    await add(s, 'FM-1005', 1);
    const order = json(await createOrder(app, s));
    expect(json(await app.inject({ method: 'GET', url: '/api/lab/products/FM-1005', headers: headers(s) })).stock).toBe(2);
    let res = await pay(app, s, order.id, DECLINED_CARD);
    expect(res.statusCode).toBe(402);
    expect(json(res).error.code).toBe('PAYMENT_DECLINED');
    expect(json(await app.inject({ method: 'GET', url: `/api/lab/orders/${order.id}`, headers: headers(s) })).status).toBe('created');
    res = await pay(app, s, order.id, TEST_CARD);
    expect(json(res).status).toBe('paid');
    res = await pay(app, s, order.id, TEST_CARD);
    expect(res.statusCode).toBe(409);

    await add(s, 'FM-1005', 1);
    const second = json(await createOrder(app, s));
    const later = headers(s, true, '2026-12-01T09:16:00+04:00');
    res = await app.inject({ method: 'GET', url: `/api/lab/orders/${second.id}`, headers: later });
    expect(json(res).status).toBe('cancelled');
    expect(json(await app.inject({ method: 'GET', url: '/api/lab/products/FM-1005', headers: later })).stock).toBe(2);
    res = await pay(app, s, second.id, TEST_CARD, later);
    expect(res.statusCode).toBe(409);
    expect(json(res).error.code).toBe('ORDER_EXPIRED');
  });

  it('validates checkout: empty cart, min order, declined / non-test / invalid card, slot', async () => {
    const s = await register(app, await cleanTenant());
    const h = headers(s);
    const base = { districtId: await districtId(app, s), street: 'Nizami küç. 10', slot: nextSlot() };
    const post = (payload: Record<string, unknown>) => app.inject({ method: 'POST', url: '/api/lab/orders', headers: { ...h, 'accept-language': 'ru' }, payload });
    let res = await post(base);
    expect(res.statusCode).toBe(422);
    expect(json(res).error.code).toBe('CART_EMPTY');

    await add(s, 'FM-1010', 2); // 2.30 < 10.00
    res = await post(base);
    expect(json(res).error).toMatchObject({ code: 'MIN_ORDER_NOT_REACHED', message: 'Минимальная сумма заказа — 10,00 ₼. Добавьте товаров ещё на 7,70 ₼' });
    await add(s, 'FM-1001');

    res = await post({ ...base, slot: { date: '2026-12-01', window: '10:00-12:00' } }); // starts in 1 h
    expect(res.statusCode).toBe(422);
    expect(json(res).error).toMatchObject({ code: 'SLOT_UNAVAILABLE', field: 'slot' });
    res = await post({ ...base, slot: undefined });
    expect(json(res).error).toMatchObject({ code: 'SLOT_REQUIRED', message: 'Выберите время доставки' });
    res = await post({ ...base, recipient: { name: 'Aysel', phone: '12345' } });
    expect(json(res).error).toMatchObject({ field: 'recipient.phone', message: 'Введите номер в формате +994 XX XXX XX XX' });
    expect(json(await app.inject({ method: 'GET', url: '/api/lab/orders', headers: h })).total).toBe(0);

    const order = json(await post(base));
    res = await pay(app, s, order.id, { ...TEST_CARD, cardNumber: '4242 4242 4242 4242' });
    expect(res.statusCode).toBe(422);
    expect(json(res).error.code).toBe('CARD_NOT_TEST');
    res = await pay(app, s, order.id, { ...TEST_CARD, cardNumber: '4111 1111 1111 1112' });
    expect(res.statusCode).toBe(400);
    expect(json(res).error.code).toBe('CARD_INVALID');
  });

  it('returns uniform validation errors', async () => {
    const t = await newTenant(app);
    const res = await app.inject({
      method: 'POST',
      url: '/api/lab/auth/register',
      headers: { 'x-lab-tenant': t.tenantToken },
      payload: { firstName: 'A', lastName: 'Quliyev', email: 'x@mail.az', phone: '+994501234567', password: 'short1', birthDate: '2000-01-01', acceptTerms: true },
    });
    expect(res.statusCode).toBe(422);
    const b = json(res);
    expect(b.error).toMatchObject({ code: 'VALIDATION_ERROR', field: 'firstName' });
    expect(Object.keys(b.error.fields)).toEqual(['firstName', 'password']);
    expect(b.requestId).toBe(res.headers['x-request-id']);
  });

  it('serves the OpenAPI document', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/lab/docs/json' });
    expect(res.statusCode).toBe(200);
    const doc = json(res);
    expect(doc.openapi).toBe('3.0.3');
    expect(Object.keys(doc.components.schemas)).toEqual(expect.arrayContaining(['Error', 'ProductSummary', 'Cart', 'Order', 'LogEntry']));
    expect(doc.paths['/api/lab/orders/{id}/cancel']).toBeDefined();
  });
});

describe('seeded data (SRS §4, §8.3, §9.3)', () => {
  it('test accounts Aysel / Leyla / Tural; Leyla has two delivered orders', async () => {
    const t = await newTenant(app);
    const leyla = await loginAs(app, t, 'leyla');
    const orders = json(await app.inject({ method: 'GET', url: '/api/lab/orders', headers: headers(leyla) }));
    expect(orders.items.map((o: { status: string }) => o.status)).toEqual(['delivered', 'delivered']);
    expect(orders.items[0].number).toMatch(/^FM-\d{8}-0001$/);
    for (const who of ['aysel', 'tural'] as const) {
      const s = await loginAs(app, t, who);
      expect(json(await app.inject({ method: 'GET', url: '/api/lab/orders', headers: headers(s) })).total).toBe(0);
    }
  });

  it('BAKU5: 99 of 100 uses consumed — the 100th works, the 101st is rejected', async () => {
    const t = await cleanTenant();
    const a = await loginAs(app, t, 'aysel');
    await add(a, 'FM-1001', 2);
    expect((await app.inject({ method: 'POST', url: '/api/lab/cart/promo', headers: headers(a), payload: { code: 'baku5' } })).statusCode).toBe(200);
    const created = await createOrder(app, a);
    expect(created.statusCode).toBe(201);
    expect((await pay(app, a, json(created).id)).statusCode).toBe(200);
    const tural = await loginAs(app, t, 'tural');
    await add(tural, 'FM-1001', 2);
    const second = await app.inject({ method: 'POST', url: '/api/lab/cart/promo', headers: headers(tural), payload: { code: 'BAKU5' } });
    expect(second.statusCode).toBe(422);
    expect(json(second).error.code).toBe('PROMO_USAGE_LIMIT');
  });

  it('zone A slot «tomorrow 12:00–14:00» is full; other zones are not', async () => {
    const t = await newTenant(app);
    const real = (district: string) =>
      app.inject({ method: 'GET', url: `/api/lab/delivery/slots?district=${district}`, headers: { 'x-lab-tenant': t.tenantToken } });
    const tomorrow = new Date(Date.now() + 4 * 3600_000 + 86_400_000).toISOString().slice(0, 10);
    const a = json(await real('nasimi')).find((x: { date: string; window: string }) => x.date === tomorrow && x.window === '12:00-14:00');
    expect(a).toMatchObject({ full: true, available: false });
    const b = json(await real('khatai')).find((x: { date: string; window: string }) => x.date === tomorrow && x.window === '12:00-14:00');
    expect(b).toMatchObject({ full: false, available: true });
  });

  it('X-Test-Now: applied on stage, ignored on prod, invalid → 400', async () => {
    const stage = await newTenant(app, { environment: 'stage' });
    const prod = await newTenant(app, { environment: 'prod' });
    const slots = async (t: Session, now: string) => app.inject({ method: 'GET', url: '/api/lab/delivery/slots', headers: { 'x-lab-tenant': t.tenantToken, 'x-test-now': now } });

    let res = await slots(stage, '2027-03-20T17:00:00+04:00');
    expect(res.headers['x-test-now-applied']).toBe('2027-03-20T13:00:00.000Z');
    const list = json(res);
    expect(list[0]).toMatchObject({ date: '2027-03-20', window: '10:00-12:00', available: false });
    expect(list.find((x: { date: string; window: string }) => x.date === '2027-03-20' && x.window === '18:00-20:00').available).toBe(false); // < 2 h
    expect(list.find((x: { date: string; window: string }) => x.date === '2027-03-20' && x.window === '20:00-22:00').available).toBe(true);
    expect(list.at(-1).date).toBe('2027-03-26');

    res = await slots(prod, '2027-03-20T17:00:00+04:00');
    expect(res.headers['x-test-now-ignored']).toBe('prod');
    expect(json(res)[0].date).not.toBe('2027-03-20');

    res = await slots(stage, 'yesterday');
    expect(res.statusCode).toBe(400);
    expect(json(res).error.code).toBe('INVALID_TEST_NOW');

    // Promo validity honours it: YAY20 worked in July 2026
    const a = await loginAs(app, await cleanTenant(), 'aysel'); // stage 1.0 has BUG-CART-08 (expired YAY20 accepted)
    await add(a, 'FM-1001', 1);
    const promo = (now: string) => app.inject({ method: 'POST', url: '/api/lab/cart/promo', headers: headers(a, true, now), payload: { code: 'YAY20' } });
    expect((await promo('2026-12-01T09:00:00+04:00')).statusCode).toBe(422);
    expect(json(await promo('2026-07-15T12:00:00+04:00'))).toMatchObject({ discount: '4.98' });
  });
});
