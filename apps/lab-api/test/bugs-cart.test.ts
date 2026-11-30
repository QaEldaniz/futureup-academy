import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { courier, createOrder, headers, json, loginAs, makeApp, pay, register, testPrisma, type Session } from './helpers';
import { bugTenant, MODES } from './bug-harness';

/**
 * M3 Cart and promo codes: BUG-CART-01, 02, 04, 06, 08…12, 14…17, BUG-API-03
 * (CART-05 / CART-07 — bugs.test.ts; CART-03 / CART-13 are storefront bugs — ui-features.test.ts).
 */
let app: FastifyInstance;
beforeAll(async () => {
  app = await makeApp();
});
afterAll(async () => {
  await app.close();
});

const H = (s: Session) => ({ ...headers(s), 'accept-language': 'ru' });
const add = (s: Session, sku: string, quantity = 1) => app.inject({ method: 'POST', url: '/api/lab/cart/items', headers: H(s), payload: { productId: sku, quantity } });
const promo = (s: Session, code: string) => app.inject({ method: 'POST', url: '/api/lab/cart/promo', headers: H(s), payload: { code } });
const cart = async (s: Session) => json(await app.inject({ method: 'GET', url: '/api/lab/cart', headers: H(s) }));

async function buyer(id: string, mode: 'on' | 'off', who: 'aysel' | 'tural' | 'leyla' = 'aysel') {
  return loginAs(app, await bugTenant(app, id, mode), who);
}

describe('M3 cart bugs', () => {
  for (const mode of MODES) {
    it(`BUG-CART-01 [${mode}] quantity 100 of Quba alması`, async () => {
      const a = await buyer('BUG-CART-01', mode);
      await add(a, 'FM-1003');
      const items = await (async (q: number) => json(await app.inject({ method: 'PATCH', url: '/api/lab/cart/items/FM-1003', headers: H(a), payload: { quantity: q } })))(100);
      if (mode === 'on') {
        expect(items.items[0]).toMatchObject({ quantity: 100, lineTotal: '235.00' });
        expect(items.warnings).toEqual([]);
      } else {
        expect(items.items[0]).toMatchObject({ quantity: 99, lineTotal: '232.65' });
        expect(items.warnings[0]).toMatchObject({ code: 'QUANTITY_LIMIT', message: 'Можно заказать не больше 99 шт. одного товара' });
      }
      const res99 = json(await app.inject({ method: 'PATCH', url: '/api/lab/cart/items/FM-1003', headers: H(a), payload: { quantity: 99 } }));
      expect(res99.items[0]).toMatchObject({ quantity: 99, lineTotal: '232.65' });
      expect(res99.warnings).toEqual([]);
    });

    it(`BUG-CART-02 [${mode}] promo code in lower case «baku5»`, async () => {
      const a = await loginAs(app, await bugTenant(app, 'BUG-CART-02', mode, {}, { stageOnly: true }), 'aysel');
      await add(a, 'FM-1001', 2);
      const res = await promo(a, 'baku5');
      if (mode === 'on') {
        expect(res.statusCode).toBe(404);
        expect(json(res).error.message).toBe('Промокод не найден');
        expect((await promo(a, 'BAKU5 ')).statusCode).toBe(404);
        expect(json(await promo(a, 'BAKU5'))).toMatchObject({ discount: '5.00', total: '44.80' });
      } else {
        expect(json(res)).toMatchObject({ discount: '5.00', total: '44.80', promo: { code: 'BAKU5' } });
      }
      expect((await promo(a, 'BAKU 5')).statusCode).toBe(404); // inner space — unknown in both modes
    });

    it(`BUG-CART-04 [${mode}] minimum order checked before the discount (NOVRUZ25 → 9,60 ₼, 1.1)`, async () => {
      const a = await buyer('BUG-CART-04', mode);
      await add(a, 'FM-1002', 2);
      const c = json(await promo(a, 'NOVRUZ25'));
      expect(c).toMatchObject({ subtotal: '12.80', discount: '3.20', total: '9.60' });
      const order = await createOrder(app, a, await courier(app, a));
      if (mode === 'on') {
        expect(c).toMatchObject({ canCheckout: true, minOrderMessage: null });
        expect(order.statusCode).toBe(201);
        expect(json(order)).toMatchObject({ subtotal: '12.80', discount: '3.20' });
      } else {
        expect(c).toMatchObject({ canCheckout: false, minOrderMessage: 'Минимальная сумма заказа — 10,00 ₼. Добавьте товаров ещё на 0,40 ₼' });
        expect(order.statusCode).toBe(422);
        expect(json(order).error.code).toBe('MIN_ORDER_NOT_REACHED');
      }
    });

    it(`BUG-CART-06 [${mode}] the second promo code does not replace the first (fixed in 1.2)`, async () => {
      const a = await buyer('BUG-CART-06', mode);
      await add(a, 'FM-1001', 2);
      expect(json(await promo(a, 'FIRST10'))).toMatchObject({ discount: '4.98' });
      const res = json(await promo(a, 'BAKU5'));
      if (mode === 'on') {
        expect(res.promos.map((p: { code: string; discount: string }) => [p.code, p.discount])).toEqual([
          ['FIRST10', '4.98'],
          ['BAKU5', '5.00'],
        ]);
        expect(res).toMatchObject({ discount: '9.98', total: '39.82', notice: null });
        const order = json(await createOrder(app, a));
        expect(order).toMatchObject({ discount: '9.98', promoCode: 'FIRST10,BAKU5' });
      } else {
        expect(res.promos).toHaveLength(1);
        expect(res).toMatchObject({ discount: '5.00', total: '44.80', notice: 'Промокод FIRST10 заменён на BAKU5' });
      }
    });

    it(`BUG-CART-08 [${mode}] expired YAY20`, async () => {
      const a = await buyer('BUG-CART-08', mode);
      await add(a, 'FM-1001', 2);
      const res = await promo(a, 'YAY20');
      if (mode === 'on') expect(json(res)).toMatchObject({ discount: '9.96', total: '39.84' });
      else {
        expect(res.statusCode).toBe(422);
        expect(json(res).error).toMatchObject({ code: 'PROMO_EXPIRED', message: 'Срок действия промокода истёк' });
      }
    });

    it(`BUG-CART-09 [${mode}] FIRST10 on the 389,00 ₼ rug — max 15,00 ₼`, async () => {
      const a = await buyer('BUG-CART-09', mode);
      await add(a, 'FM-1005');
      const res = json(await promo(a, 'FIRST10'));
      expect(res).toMatchObject(mode === 'on' ? { discount: '38.90', total: '350.10' } : { discount: '15.00', total: '374.00' });
    });

    it(`BUG-CART-10 [${mode}] NOVRUZ25 on a product with a seller discount (1.2)`, async () => {
      const a = await buyer('BUG-CART-10', mode);
      await add(a, 'FM-1006');
      const alone = await promo(a, 'NOVRUZ25');
      await add(a, 'FM-1013');
      if (mode === 'on') {
        expect(json(alone)).toMatchObject({ discount: '16.25' });
        expect(await cart(a)).toMatchObject({ subtotal: '84.99', discount: '21.25', total: '63.74' });
      } else {
        expect(alone.statusCode).toBe(422);
        expect(json(alone).error.message).toBe('В корзине нет товаров, на которые действует этот промокод');
        expect(json(await promo(a, 'NOVRUZ25'))).toMatchObject({ subtotal: '84.99', discount: '5.00', total: '79.99' });
      }
    });

    it(`BUG-CART-11 [${mode}] ERZAQ3 without «Ərzaq» items`, async () => {
      const a = await buyer('BUG-CART-11', mode);
      await add(a, 'FM-1001', 2);
      const res = await promo(a, 'ERZAQ3');
      if (mode === 'on') expect(json(res)).toMatchObject({ discount: '3.00', total: '46.80' });
      else {
        expect(res.statusCode).toBe(422);
        expect(json(res).error.message).toBe('В корзине нет товаров, на которые действует этот промокод');
      }
    });

    it(`BUG-CART-12 [${mode}] NOVRUZ25 stays after the seller discounts the thermos`, async () => {
      const t = await bugTenant(app, 'BUG-CART-12', mode);
      const a = await loginAs(app, t, 'aysel');
      await add(a, 'FM-1013');
      await add(a, 'FM-1015');
      expect(json(await promo(a, 'NOVRUZ25'))).toMatchObject({ discount: '10.25', total: '30.75' });
      const admin = await loginAs(app, t, 'texno');
      const set = await app.inject({ method: 'PATCH', url: '/api/lab/admin/products/FM-1013', headers: headers(admin), payload: { price: 16, oldPrice: 20 } });
      expect(set.statusCode).toBe(200);
      const c = await cart(a);
      expect(c.warnings[0].message).toMatch(/изменилась: было 20,00 ₼, стало 16,00 ₼$/);
      expect(c.subtotal).toBe('37.00');
      const expected = mode === 'on' ? { discount: '10.25', total: '26.75' } : { discount: '5.25', total: '31.75' };
      expect(c).toMatchObject(expected);
      const order = json(await createOrder(app, a));
      const paid = json(await pay(app, a, order.id));
      expect(paid).toMatchObject({ status: 'paid', ...{ discount: expected.discount } });
      const row = await testPrisma().order.findFirst({ where: { id: order.id } });
      expect(row!.discount.toFixed(2)).toBe(expected.discount);
    });

    it(`BUG-CART-14 [${mode}] double click «Применить» BAKU5`, async () => {
      const t = await bugTenant(app, 'BUG-CART-14', mode);
      const tural = await loginAs(app, t, 'tural');
      await add(tural, 'FM-1001', 2);
      const [r1, r2] = await Promise.all([promo(tural, 'BAKU5'), promo(tural, 'BAKU5')]);
      expect([r1.statusCode, r2.statusCode]).toEqual([200, 200]);
      const c = await cart(tural);
      const rows = await testPrisma().cartPromo.count({ where: { tenantId: t.tenantId } });
      if (mode === 'on') {
        expect(c).toMatchObject({ discount: '10.00', total: '39.80' });
        expect(rows).toBe(2);
        const order = json(await createOrder(app, tural));
        expect(json(await pay(app, tural, order.id)).total).toBe('39.80');
        expect(await testPrisma().promoRedemption.count({ where: { tenantId: t.tenantId, orderId: order.id } })).toBe(2);
      } else {
        expect(c).toMatchObject({ discount: '5.00', total: '44.80' });
        expect(rows).toBe(1);
      }
    });

    it(`BUG-CART-15 [${mode}] BAKU5 works the 101st time`, async () => {
      const t = await bugTenant(app, 'BUG-CART-15', mode);
      const db = testPrisma();
      const used = () => db.promoRedemption.count({ where: { tenantId: t.tenantId, promoCode: { code: 'BAKU5' } } });
      expect(await used()).toBe(99);
      const a = await loginAs(app, t, 'aysel');
      await add(a, 'FM-1001', 2);
      expect((await promo(a, 'BAKU5')).statusCode).toBe(200);
      const o1 = json(await createOrder(app, a));
      expect((await pay(app, a, o1.id)).statusCode).toBe(200);
      expect(await used()).toBe(100);
      const tural = await loginAs(app, t, 'tural');
      await add(tural, 'FM-1001', 2);
      const res = await promo(tural, 'BAKU5');
      if (mode === 'on') {
        expect(json(res)).toMatchObject({ discount: '5.00' });
        const o2 = json(await createOrder(app, tural));
        expect((await pay(app, tural, o2.id)).statusCode).toBe(200);
        expect(await used()).toBe(101);
        const third = await register(app, t);
        await add(third, 'FM-1001', 2);
        expect(json(await promo(third, 'BAKU5')).error.code).toBe('PROMO_USAGE_LIMIT');
      } else {
        expect(res.statusCode).toBe(422);
        expect(json(res).error).toMatchObject({ code: 'PROMO_USAGE_LIMIT', message: 'Лимит использований промокода исчерпан' });
        expect(await used()).toBe(100);
      }
    });

    it(`BUG-CART-16 [${mode}] the seller discount applied twice in the cart`, async () => {
      const a = await buyer('BUG-CART-16', mode);
      expect(json(await app.inject({ method: 'GET', url: '/api/lab/products/FM-1004', headers: H(a) }))).toMatchObject({ price: '18.00', oldPrice: '22.50', discountPercent: 20 });
      await add(a, 'FM-1004');
      await add(a, 'FM-1006');
      const c = await cart(a);
      const prices = c.items.map((i: { sku: string; unitPrice: string }) => [i.sku, i.unitPrice]);
      if (mode === 'on') {
        expect(prices).toEqual([
          ['FM-1004', '14.40'],
          ['FM-1006', '52.64'],
        ]);
      } else {
        expect(prices).toEqual([
          ['FM-1004', '18.00'],
          ['FM-1006', '64.99'],
        ]);
        expect(c.subtotal).toBe('82.99');
      }
    });

    it(`BUG-CART-17 [${mode}] FIRST10 from 23,25 ₼ rounds down`, async () => {
      const a = await buyer('BUG-CART-17', mode);
      for (const sku of ['FM-1011', 'FM-1002', 'FM-1016']) await add(a, sku);
      const c = json(await promo(a, 'FIRST10'));
      const order = json(await createOrder(app, a, await courier(app, a, 'sabail')));
      if (mode === 'on') {
        expect(c).toMatchObject({ subtotal: '23.25', discount: '2.32', total: '20.93' });
        expect(order).toMatchObject({ discount: '2.32', deliveryFee: '3.00', total: '23.93' });
      } else {
        expect(c).toMatchObject({ subtotal: '23.25', discount: '2.33', total: '20.92' });
        expect(order).toMatchObject({ discount: '2.33', deliveryFee: '3.00', total: '23.92' });
      }
    });
  }
});

describe('M14 cart contract', () => {
  for (const mode of MODES) {
    it(`BUG-API-03 [${mode}] POST /cart/items with an empty body (1.1)`, async () => {
      const t = await bugTenant(app, 'BUG-API-03', mode);
      const a = await loginAs(app, t, 'aysel');
      const res = await app.inject({ method: 'POST', url: '/api/lab/cart/items', headers: H(a), payload: {} });
      const rid = res.headers['x-request-id'] as string;
      const [log] = json(await app.inject({ method: 'GET', url: `/api/lab/logs?requestId=${rid}`, headers: H(a) }));
      if (mode === 'on') {
        expect(res.statusCode).toBe(500);
        expect(json(res)).toEqual({ statusCode: 500, error: 'Internal Server Error', message: "Cannot read properties of undefined (reading 'id')" });
        expect(log).toMatchObject({ status: 500, level: 'ERROR' });
        expect(log.message).toContain("Cannot read properties of undefined (reading 'id')");
      } else {
        expect(res.statusCode).toBe(422);
        expect(json(res).error).toMatchObject({ code: 'VALIDATION_ERROR', fields: { productId: 'Поле обязательно для заполнения', quantity: 'Поле обязательно для заполнения' }, requestId: rid });
        expect(log).toMatchObject({ status: 422, level: 'WARN' });
      }
      const unknown = await app.inject({ method: 'POST', url: '/api/lab/cart/items', headers: H(a), payload: { productId: 'FM-99999', quantity: 1 } });
      expect(unknown.statusCode).toBe(404);
    });
  }
});
