import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { courier, createOrder, districtId, headers, json, loginAs, makeApp, type Session } from './helpers';
import { bugTenant, MODES } from './bug-harness';

/** M4 Checkout and delivery: BUG-DLV-01…06. */
let app: FastifyInstance;
beforeAll(async () => {
  app = await makeApp();
});
afterAll(async () => {
  await app.close();
});

const H = (s: Session, now?: string | null) => ({ ...headers(s, true, now === undefined ? '2026-12-01T09:00:00+04:00' : now), 'accept-language': 'ru' });
const add = (s: Session, sku: string, quantity = 1) => app.inject({ method: 'POST', url: '/api/lab/cart/items', headers: H(s), payload: { productId: sku, quantity } });
const quote = async (s: Session, district: string) =>
  json(await app.inject({ method: 'POST', url: '/api/lab/delivery/quote', headers: H(s), payload: { districtId: await districtId(app, s, district) } }));

describe('M4 delivery bugs', () => {
  for (const mode of MODES) {
    it(`BUG-DLV-01 [${mode}] Binəqədi priced as zone C (1.0, fixed in 1.1)`, async () => {
      const a = await loginAs(app, await bugTenant(app, 'BUG-DLV-01', mode), 'aysel');
      await add(a, 'FM-1002', 2);
      const q = await quote(a, 'binagadi');
      const order = json(await createOrder(app, a, await courier(app, a, 'binagadi', { street: 'Mirzə Ağa Əliyev küç.', house: '12' })));
      expect(json(await app.inject({ method: 'POST', url: '/api/lab/delivery/quote', headers: H(a), payload: { districtId: 'sabunchu' } })).zone).toBe('B');
      if (mode === 'on') {
        expect(q).toMatchObject({ zone: 'C', fee: '6.00' });
        expect(order).toMatchObject({ deliveryFee: '6.00', total: '18.80' });
      } else {
        expect(q).toMatchObject({ zone: 'B', fee: '4.00' });
        expect(order).toMatchObject({ deliveryFee: '4.00', total: '16.80' });
      }
    });

    it(`BUG-DLV-02 [${mode}] exactly 30,000 kg (6 × Düyü)`, async () => {
      const a = await loginAs(app, await bugTenant(app, 'BUG-DLV-02', mode, {}, { stageOnly: true }), 'aysel');
      await add(a, 'FM-1009', 6);
      const q = await quote(a, 'yasamal');
      const res = await createOrder(app, a, await courier(app, a, 'yasamal'), H(a));
      if (mode === 'on') {
        expect(q.deliverable).toBe(false);
        expect(res.statusCode).toBe(422);
        expect(json(res).error.message).toBe('Вес заказа превышает 30 кг. Разделите заказ или выберите самовывоз');
        const pickup = await createOrder(app, a, { deliveryMethod: 'pickup' });
        expect(json(pickup)).toMatchObject({ deliveryMethod: 'pickup', deliveryFee: '0.00', total: '59.40' });
      } else {
        expect(q).toMatchObject({ deliverable: true, baseFee: '0.00', weightFee: '5.00', fee: '5.00', total: '64.40' });
        expect(json(res)).toMatchObject({ total: '64.40' });
      }
    });

    it(`BUG-DLV-03 [${mode}] recipient phone 0501234567 at checkout`, async () => {
      const a = await loginAs(app, await bugTenant(app, 'BUG-DLV-03', mode, {}, { stageOnly: true }), 'aysel');
      await add(a, 'FM-1001');
      const body = await courier(app, a, 'nasimi', { recipient: { name: 'Aysel Məmmədova', phone: '0501234567' } });
      const next = await app.inject({ method: 'POST', url: '/api/lab/orders/preview', headers: H(a), payload: body }); // «Далее»
      if (mode === 'on') {
        expect(next.statusCode).toBe(422);
        expect(json(next).error).toMatchObject({ field: 'recipient.phone', message: 'Введите номер в формате +994 XX XXX XX XX' });
        expect(json(await app.inject({ method: 'POST', url: '/api/lab/orders/preview', headers: H(a), payload: { ...body, recipient: { name: 'A', phone: '+994501234567' } } }))).toMatchObject({ total: '27.90' });
      } else {
        expect(json(next)).toMatchObject({ recipient: { phone: '+994501234567' }, subtotal: '24.90', deliveryFee: '3.00', total: '27.90' });
        expect(json(await createOrder(app, a, body)).recipient).toEqual({ name: 'Aysel Məmmədova', phone: '+994501234567' });
      }
    });

    it(`BUG-DLV-04 [${mode}] weight surcharge skipped with free delivery (1.1)`, async () => {
      const a = await loginAs(app, await bugTenant(app, 'BUG-DLV-04', mode), 'aysel');
      await add(a, 'FM-1008');
      await add(a, 'FM-1001', 2);
      const q = await quote(a, 'narimanov');
      expect(q.weightKg).toBe(23.1);
      expect(q).toMatchObject(mode === 'on' ? { fee: '0.00', total: '53.00' } : { baseFee: '0.00', weightFee: '5.00', fee: '5.00', total: '58.00' });
    });

    it(`BUG-DLV-05 [${mode}] slot 18:00–20:00 bookable at 17:00 (1.2)`, async () => {
      const t = await bugTenant(app, 'BUG-DLV-05', mode);
      const at = (now: string) =>
        app.inject({ method: 'GET', url: `/api/lab/delivery/slots?district=${encodeURIComponent('Nəsimi')}&date=2026-12-01`, headers: { 'x-lab-tenant': t.tenantToken, 'x-test-now': now } });
      const slots = json(await at('2026-12-01T17:00:00+04:00'));
      const win = (w: string) => slots.find((s: { window: string }) => s.window === w);
      expect(win('20:00-22:00').available).toBe(true);
      expect(win('18:00-20:00').available).toBe(mode === 'on');
      // 16:00 sharp: 2 hours before the start — available in both modes
      expect(json(await at('2026-12-01T16:00:00+04:00')).find((s: { window: string }) => s.window === '18:00-20:00').available).toBe(true);
      const a = await loginAs(app, t, 'aysel');
      await add(a, 'FM-1001');
      const res = await createOrder(app, a, await courier(app, a, 'nasimi', { slot: { date: '2026-12-01', window: '18:00-20:00' } }), H(a, '2026-12-01T17:00:00+04:00'));
      expect(res.statusCode).toBe(mode === 'on' ? 201 : 422);
    });

    it(`BUG-DLV-06 [${mode}] slot capacity counted per district, not per zone`, async () => {
      // Real time: the seeded full slot is «tomorrow 12:00–14:00» relative to the reset.
      const t = await bugTenant(app, 'BUG-DLV-06', mode);
      const tomorrow = new Date(Date.now() + 4 * 3600_000 + 86_400_000).toISOString().slice(0, 10);
      const slot = async (district: string) =>
        json(await app.inject({ method: 'GET', url: `/api/lab/delivery/slots?district=${district}&date=${tomorrow}`, headers: { 'x-lab-tenant': t.tenantToken } })).find(
          (s: { window: string }) => s.window === '12:00-14:00',
        );
      expect(await slot('nasimi')).toMatchObject({ full: true, available: false });
      const a = await loginAs(app, t, 'aysel');
      await app.inject({ method: 'POST', url: '/api/lab/cart/items', headers: headers(a, true, null), payload: { productId: 'FM-1001', quantity: 1 } });
      const res = await createOrder(app, a, await courier(app, a, 'yasamal', { slot: { date: tomorrow, window: '12:00-14:00' } }), headers(a, true, null));
      if (mode === 'on') {
        for (const d of ['yasamal', 'sabail', 'narimanov', 'nizami']) expect(await slot(d)).toMatchObject({ full: false, available: true });
        expect(res.statusCode).toBe(201);
      } else {
        expect(await slot('yasamal')).toMatchObject({ full: true, available: false });
        expect(res.statusCode).toBe(422);
        expect(json(res).error.code).toBe('SLOT_FULL');
      }
      expect(await slot('khatai')).toMatchObject({ full: false }); // zone B is free in both modes
    });
  }
});
