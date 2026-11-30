import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { courier, createOrder, DECLINED_CARD, headers, json, loginAs, makeApp, pay, placeAndPay, TEST_CARD, TEST_NOW, testPrisma, type Session } from './helpers';
import { bugTenant, MODES } from './bug-harness';

/** M5 Orders and payment: BUG-ORD-02…14, BUG-API-04, BUG-LOG-01 (ORD-01 — bugs.test.ts). */
let app: FastifyInstance;
beforeAll(async () => {
  app = await makeApp();
});
afterAll(async () => {
  await app.close();
});

const H = (s: Session, now: string | null = TEST_NOW) => ({ ...headers(s, true, now), 'accept-language': 'ru' });
const add = (s: Session, sku: string, quantity = 1, now: string | null = TEST_NOW) =>
  app.inject({ method: 'POST', url: '/api/lab/cart/items', headers: H(s, now), payload: { productId: sku, quantity } });
const getOrder = async (s: Session, id: string, now: string | null = TEST_NOW) => app.inject({ method: 'GET', url: `/api/lab/orders/${id}`, headers: H(s, now) });
const stockOf = async (s: Session, sku: string, now: string | null = TEST_NOW) =>
  json(await app.inject({ method: 'GET', url: `/api/lab/products/${sku}`, headers: H(s, now) })).stock as number;
const setStatus = (admin: Session, id: string, status: string) =>
  app.inject({ method: 'PATCH', url: `/api/lab/admin/orders/${id}/status`, headers: H(admin), payload: { status } });

/** Aysel with a paid order of 2 × FM-1001 (49,80 ₼, Nəsimi — free delivery). */
async function paidOrder(t: Session) {
  const a = await loginAs(app, t, 'aysel');
  await add(a, 'FM-1001', 2);
  return { a, order: await placeAndPay(app, a) };
}

describe('M5 order bugs', () => {
  for (const mode of MODES) {
    it(`BUG-ORD-02 [${mode}] unpaid order is not cancelled after 15 minutes`, async () => {
      const t = await bugTenant(app, 'BUG-ORD-02', mode, {}, { stageOnly: true });
      const tural = await loginAs(app, t, 'tural');
      await add(tural, 'FM-1005');
      const order = json(await createOrder(app, tural));
      expect(await stockOf(tural, 'FM-1005')).toBe(2); // «Осталось 2 шт.» (1 in reserve)
      const later = '2026-12-01T09:40:00+04:00';
      const seen = json(await getOrder(tural, order.id, later));
      const res = await pay(app, tural, order.id, TEST_CARD, H(tural, later));
      if (mode === 'on') {
        expect(seen.status).toBe('created');
        expect(await stockOf(tural, 'FM-1005', later)).toBe(2);
        expect(res.statusCode).toBe(200);
        expect(json(res).status).toBe('paid');
      } else {
        expect(seen.status).toBe('cancelled');
        expect(seen.history.at(-1)).toMatchObject({ from: 'created', to: 'cancelled', actor: 'system' });
        expect(await stockOf(tural, 'FM-1005', later)).toBe(3);
        expect(res.statusCode).toBe(409);
        expect(json(res).error.message).toBe('Время на оплату истекло. Заказ отменён');
      }
    });

    it(`BUG-ORD-03 [${mode}] seller moves paid → delivered directly`, async () => {
      const t = await bugTenant(app, 'BUG-ORD-03', mode);
      const { a, order } = await paidOrder(t);
      const admin = await loginAs(app, t, 'texno');
      expect((await setStatus(a, order.id, 'assembling')).statusCode).toBe(403); // buyer token
      const res = await setStatus(admin, order.id, 'delivered');
      const after = json(await getOrder(a, order.id));
      if (mode === 'on') {
        expect(res.statusCode).toBe(200);
        expect(after.status).toBe('delivered');
        expect(after.history.map((h: { from: string; to: string }) => `${h.from}→${h.to}`)).toEqual(['created→paid', 'paid→delivered']);
      } else {
        expect(res.statusCode).toBe(409);
        expect(after.status).toBe('paid');
      }
    });

    it(`BUG-ORD-04 [${mode}] cancelled order back to assembling (1.1)`, async () => {
      const t = await bugTenant(app, 'BUG-ORD-04', mode);
      const { a, order } = await paidOrder(t);
      expect(json(await app.inject({ method: 'POST', url: `/api/lab/orders/${order.id}/cancel`, headers: H(a) })).status).toBe('cancelled');
      const admin = await loginAs(app, t, 'texno');
      const res = await setStatus(admin, order.id, 'assembling');
      if (mode === 'on') {
        expect(res.statusCode).toBe(200);
        expect(json(res)).toMatchObject({ status: 'assembling', payment: { status: 'refunded' } });
      } else {
        expect(res.statusCode).toBe(409);
        expect(json(await getOrder(a, order.id)).status).toBe('cancelled');
      }
    });

    it(`BUG-ORD-05 [${mode}] support refunds an order delivered 20 days ago`, async () => {
      // Real time: Leyla's orders were delivered 5 and 20 days before the reset.
      const t = await bugTenant(app, 'BUG-ORD-05', mode, {}, { stageOnly: true });
      const support = await loginAs(app, t, 'support');
      const list = json(await app.inject({ method: 'GET', url: '/api/lab/support/orders?buyer=leyla', headers: H(support, null) }));
      expect(list.items).toHaveLength(2);
      const [recent, old] = list.items; // newest first
      const res = await app.inject({ method: 'POST', url: `/api/lab/support/orders/${old.id}/refund`, headers: H(support, null) });
      if (mode === 'on') {
        expect(res.statusCode).toBe(200);
        expect(json(res)).toMatchObject({ status: 'refunded', payment: { status: 'refunded' } });
      } else {
        expect(res.statusCode).toBe(409);
        expect(json(res).error.message).toBe('Возврат возможен в течение 14 дней после доставки');
      }
      const ok = json(await app.inject({ method: 'POST', url: `/api/lab/support/orders/${recent.id}/refund`, headers: H(support, null) }));
      expect(ok).toMatchObject({ status: 'refunded', refunds: [{ amount: '12.80' }] }); // delivery 3.00 is not returned (ORD-6)
    });

    it(`BUG-ORD-06 [${mode}] cancelling a paid order returns no money`, async () => {
      const t = await bugTenant(app, 'BUG-ORD-06', mode, {}, { stageOnly: true });
      const { a, order } = await paidOrder(t);
      const res = json(await app.inject({ method: 'POST', url: `/api/lab/orders/${order.id}/cancel`, headers: H(a) }));
      const refunds = await testPrisma().refund.count({ where: { tenantId: t.tenantId, orderId: order.id } });
      expect(res.status).toBe('cancelled');
      if (mode === 'on') {
        expect(res.payment.status).toBe('succeeded');
        expect(res.refunds).toEqual([]);
        expect(refunds).toBe(0);
      } else {
        expect(res.payment.status).toBe('refunded');
        expect(res.refunds).toEqual([expect.objectContaining({ amount: '49.80' })]);
        expect(refunds).toBe(1);
      }
    });

    it(`BUG-ORD-07 [${mode}] declined card cancels the order (fixed in 1.2)`, async () => {
      const t = await bugTenant(app, 'BUG-ORD-07', mode);
      const a = await loginAs(app, t, 'aysel');
      await add(a, 'FM-1001', 2);
      const order = json(await createOrder(app, a));
      const declined = await pay(app, a, order.id, DECLINED_CARD, H(a));
      expect(declined.statusCode).toBe(402);
      expect(json(declined).error.message).toBe('Оплата отклонена банком. Попробуйте другую карту');
      const retry = await pay(app, a, order.id, TEST_CARD, H(a));
      if (mode === 'on') {
        expect(json(await getOrder(a, order.id)).status).toBe('cancelled');
        expect(retry.statusCode).toBe(409);
      } else {
        expect(retry.statusCode).toBe(200);
        expect(json(retry).status).toBe('paid');
      }
    });

    it(`BUG-ORD-08 [${mode}] new orders at the bottom of «Мои заказы»`, async () => {
      const t = await bugTenant(app, 'BUG-ORD-08', mode, {}, { stageOnly: true });
      const leyla = await loginAs(app, t, 'leyla');
      await add(leyla, 'FM-1001');
      const order = await placeAndPay(app, leyla);
      const list = json(await app.inject({ method: 'GET', url: '/api/lab/orders', headers: H(leyla) })).items;
      expect(list).toHaveLength(3);
      if (mode === 'on') expect(list.at(-1).id).toBe(order.id);
      else expect(list[0].id).toBe(order.id);
    });

    it(`BUG-ORD-09 [${mode}] orders.total in the DB without delivery`, async () => {
      const t = await bugTenant(app, 'BUG-ORD-09', mode);
      const a = await loginAs(app, t, 'aysel');
      await add(a, 'FM-1002', 2);
      const order = await placeAndPay(app, a, await courier(app, a, 'khatai'));
      expect(order).toMatchObject({ subtotal: '12.80', deliveryFee: '4.00', total: '16.80' }); // the screen is right in both modes
      const [row] = await testPrisma().$queryRaw<Array<{ subtotal: string; discount: string; fee: string; total: string; amount: string }>>`
        SELECT o.subtotal::text, o.discount::text, o."deliveryFee"::text AS fee, o.total::text, p.amount::text
        FROM orders o JOIN payments p ON p."orderId" = o.id WHERE o.id = ${order.id}`;
      expect(row).toMatchObject({ subtotal: '12.80', discount: '0.00', fee: '4.00', amount: '16.80' });
      expect(row.total).toBe(mode === 'on' ? '12.80' : '16.80');
    });

    it(`BUG-ORD-10 [${mode}] seller transitions missing from the status history (1.2)`, async () => {
      const t = await bugTenant(app, 'BUG-ORD-10', mode);
      const { a, order } = await paidOrder(t);
      const admin = await loginAs(app, t, 'texno');
      for (const st of ['assembling', 'delivering', 'delivered']) expect((await setStatus(admin, order.id, st)).statusCode).toBe(200);
      const rows = await testPrisma().orderStatusHistory.findMany({ where: { orderId: order.id }, orderBy: { createdAt: 'asc' } });
      const path = rows.map((r) => `${r.fromStatus}→${r.toStatus}`);
      if (mode === 'on') expect(path).toEqual(['created→paid', 'delivering→delivered']);
      else {
        expect(path).toEqual(['created→paid', 'paid→assembling', 'assembling→delivering', 'delivering→delivered']);
        expect(rows.map((r) => r.actorRole)).toEqual(['gateway', 'seller_admin', 'seller_admin', 'seller_admin']);
      }
      expect(json(await getOrder(a, order.id)).status).toBe('delivered');
    });

    it(`BUG-ORD-11 [${mode}] repeated pay request charges twice`, async () => {
      const t = await bugTenant(app, 'BUG-ORD-11', mode);
      const a = await loginAs(app, t, 'aysel');
      await add(a, 'FM-1001', 2);
      const order = json(await createOrder(app, a));
      const [p1, p2] = await Promise.all([pay(app, a, order.id), pay(app, a, order.id)]);
      const payments = await testPrisma().payment.findMany({ where: { orderId: order.id, status: 'succeeded' } });
      if (mode === 'on') {
        expect([p1.statusCode, p2.statusCode]).toEqual([200, 200]);
        expect(payments.map((p) => p.amount.toFixed(2))).toEqual(['49.80', '49.80']);
      } else {
        expect([p1.statusCode, p2.statusCode].sort()).toEqual([200, 409]);
        expect(payments).toHaveLength(1);
      }
      // after «Оплачен» a new pay request is 409 in both modes
      expect((await pay(app, a, order.id)).statusCode).toBe(409);
    });

    it(`BUG-ORD-12 [${mode}] the last honey jar sold twice`, async () => {
      const t = await bugTenant(app, 'BUG-ORD-12', mode);
      const a = await loginAs(app, t, 'aysel');
      const tural = await loginAs(app, t, 'tural');
      await add(a, 'FM-1004');
      await add(tural, 'FM-1004');
      const [r1, r2] = await Promise.all([createOrder(app, a, await courier(app, a), H(a)), createOrder(app, tural, await courier(app, tural), H(tural))]);
      const stock = () => testPrisma().$queryRaw<Array<{ quantity: number }>>`
        SELECT s.quantity FROM stock s JOIN products p ON p.id = s."productId" WHERE p."tenantId" = ${t.tenantId} AND p.sku = 'FM-1004'`;
      if (mode === 'on') {
        expect([r1.statusCode, r2.statusCode]).toEqual([201, 201]);
        expect((await pay(app, a, json(r1).id)).statusCode).toBe(200);
        expect((await pay(app, tural, json(r2).id)).statusCode).toBe(200);
        expect((await stock())[0].quantity).toBe(-1);
      } else {
        expect([r1.statusCode, r2.statusCode].sort()).toEqual([201, 409]);
        const loser = r1.statusCode === 409 ? r1 : r2;
        expect(json(loser).error.message).toMatch(/^Товар «.+» закончился\. Доступно: 0 шт\.$/);
        expect((await stock())[0].quantity).toBe(1);
      }
    });

    it(`BUG-ORD-13 [${mode}] unitPrice from the request body`, async () => {
      const t = await bugTenant(app, 'BUG-ORD-13', mode);
      const a = await loginAs(app, t, 'aysel');
      const cart = json(await add(a, 'FM-1005'));
      const body = await courier(app, a, 'sabail', { items: [{ productId: cart.items[0].productId, quantity: 1, unitPrice: '1.00' }] });
      const res = await createOrder(app, a, body);
      const paid = json(await pay(app, a, json(res).id));
      if (mode === 'on') {
        expect(paid).toMatchObject({ subtotal: '1.00', deliveryFee: '5.00', total: '6.00', status: 'paid' });
        expect(paid.items[0].unitPrice).toBe('1.00');
      } else {
        expect(paid).toMatchObject({ subtotal: '389.00', deliveryFee: '2.00', total: '391.00', status: 'paid' });
        expect(paid.items[0].unitPrice).toBe('389.00');
      }
    });

    it(`BUG-ORD-14 [${mode}] an order cancelled in another tab is paid`, async () => {
      const t = await bugTenant(app, 'BUG-ORD-14', mode);
      const tural = await loginAs(app, t, 'tural');
      await add(tural, 'FM-1006');
      const order = json(await createOrder(app, tural));
      expect(await stockOf(tural, 'FM-1006')).toBe(6);
      expect(json(await app.inject({ method: 'POST', url: `/api/lab/orders/${order.id}/cancel`, headers: H(tural) })).status).toBe('cancelled');
      expect(await stockOf(tural, 'FM-1006')).toBe(7);
      const res = await pay(app, tural, order.id, TEST_CARD, H(tural));
      const rid = res.headers['x-request-id'] as string;
      if (mode === 'on') {
        expect(res.statusCode).toBe(200);
        expect(json(res).status).toBe('paid');
        expect(json(res).history.at(-1)).toMatchObject({ from: 'cancelled', to: 'paid' });
        expect(await testPrisma().payment.count({ where: { orderId: order.id, status: 'succeeded' } })).toBe(1);
        expect(await stockOf(tural, 'FM-1006')).toBe(6);
        const [log] = json(await app.inject({ method: 'GET', url: `/api/lab/logs?requestId=${rid}`, headers: H(tural) }));
        expect(log).toMatchObject({ level: 'WARN' });
        expect(log.message).toContain('not in created state');
      } else {
        expect(res.statusCode).toBe(409);
        expect(json(await getOrder(tural, order.id)).status).toBe('cancelled');
        expect(await testPrisma().payment.count({ where: { orderId: order.id } })).toBe(0);
      }
    });
  }
});

describe('M14 / M15 order bugs', () => {
  for (const mode of MODES) {
    it(`BUG-API-04 [${mode}] GET /orders/{id} of another buyer`, async () => {
      const t = await bugTenant(app, 'BUG-API-04', mode);
      const leyla = await loginAs(app, t, 'leyla');
      const [own] = json(await app.inject({ method: 'GET', url: '/api/lab/orders', headers: H(leyla) })).items;
      const tural = await loginAs(app, t, 'tural');
      const res = await getOrder(tural, own.id);
      if (mode === 'on') {
        expect(res.statusCode).toBe(200);
        expect(json(res)).toMatchObject({ id: own.id, recipient: { name: 'Leyla Həsənova', phone: '+994553002002' } });
      } else {
        expect(res.statusCode).toBe(404);
      }
      expect((await app.inject({ method: 'POST', url: `/api/lab/orders/${own.id}/cancel`, headers: H(tural) })).statusCode).toBe(404);
    });

    it(`BUG-LOG-01 [${mode}] full card number in the log of a declined payment`, async () => {
      const t = await bugTenant(app, 'BUG-LOG-01', mode);
      const a = await loginAs(app, t, 'aysel');
      await add(a, 'FM-1001', 2);
      const order = json(await createOrder(app, a));
      const declined = await pay(app, a, order.id, DECLINED_CARD);
      const ok = await pay(app, a, order.id, TEST_CARD);
      const logOf = async (r: { headers: Record<string, unknown> }) =>
        json(await app.inject({ method: 'GET', url: `/api/lab/logs?requestId=${r.headers['x-request-id']}`, headers: H(a) }))[0];
      const bad = await logOf(declined);
      expect(bad).toMatchObject({ level: 'WARN', status: 402 });
      expect(bad.body).not.toContain('4000 0000 0000 0002');
      expect(bad.message).toBe(mode === 'on' ? 'payment declined for card 4000000000000002, cvv=123' : 'payment declined for card 4000 **** **** 0002');
      expect((await logOf(ok)).message).toBe('payment approved for card 4111 **** **** 1111');
    });
  }
});
