import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { json, loginAs, makeApp, newTenant, type Session } from './helpers';
import { bugTenant, MODES } from './bug-harness';
// The storefront's pure rendering helpers — the same code the pages run (apps/lab-web).
import { mergeCartAfterQuantityChange, productPagePrice, productTitleClass, promoBlockStyle, registerSubmitLabel } from '../../lab-web/src/lib/ui-features';
import { DICTS, formatMoney } from '../../lab-web/src/i18n/dict';

/**
 * Storefront bugs (BUG-ACC-10, BUG-CAT-01, BUG-CAT-06, BUG-CART-03, BUG-CART-13): the API hands the web an opaque
 * switch map in GET /tenant; the web helpers turn it into the visible behaviour. Checked end to end: tenant → map → render.
 */
let app: FastifyInstance;
beforeAll(async () => {
  app = await makeApp();
});
afterAll(async () => {
  await app.close();
});

async function features(s: Session) {
  const res = await app.inject({ method: 'GET', url: '/api/lab/tenant', headers: { 'x-lab-tenant': s.tenantToken } });
  expect(res.statusCode).toBe(200);
  return json(res).features as Record<string, boolean>;
}

describe('the browser never sees bug ids', () => {
  it('GET /tenant returns the same opaque keys for every release; no ids or titles', async () => {
    const keys = new Set<string>();
    for (const release of ['1.0', '1.1', '1.2']) {
      const t = await newTenant(app, { release });
      const res = await app.inject({ method: 'GET', url: '/api/lab/tenant', headers: { 'x-lab-tenant': t.tenantToken } });
      expect(res.body).not.toMatch(/BUG-|ACC-|CART-|CAT-/);
      const f = json(res).features;
      for (const k of Object.keys(f)) keys.add(k);
      expect(Object.keys(f)).toHaveLength(5);
    }
    expect(keys.size).toBe(5);
  });
});

describe('storefront bugs', () => {
  for (const mode of MODES) {
    it(`BUG-ACC-10 [${mode}] az register button in Russian`, async () => {
      const f = await features(await bugTenant(app, 'BUG-ACC-10', mode));
      const dict = { az: DICTS.az['auth.submit'], ru: DICTS.ru['auth.submit'], en: DICTS.en['auth.submit'] };
      expect(registerSubmitLabel('az', f, dict)).toBe(mode === 'on' ? 'Зарегистрироваться' : 'Qeydiyyatdan keç');
      expect(registerSubmitLabel('en', f, dict)).toBe('Sign up');
      expect(registerSubmitLabel('ru', f, dict)).toBe('Зарегистрироваться');
    });

    it(`BUG-CAT-01 [${mode}] 360 px: long title is not clamped`, async () => {
      const f = await features(await bugTenant(app, 'BUG-CAT-01', mode));
      // fm-title-noclamp: clamped from 375 px (globals.css), unclamped and overlapping below — the bug lives at 360 px only.
      expect(productTitleClass(f)).toBe(mode === 'on' ? 'fm-title-noclamp' : 'line-clamp-2');
    });

    it(`BUG-CAT-06 [${mode}] product page price «64.99 AZN» (1.2)`, async () => {
      const t = await bugTenant(app, 'BUG-CAT-06', mode);
      const f = await features(t);
      const p = json(await app.inject({ method: 'GET', url: '/api/lab/products/FM-1006', headers: { 'x-lab-tenant': t.tenantToken } }));
      const page = [productPagePrice(p.price, f, formatMoney), productPagePrice(p.oldPrice, f, formatMoney)];
      expect(page).toEqual(mode === 'on' ? ['64.99 AZN', '79.99 AZN'] : ['64,99 ₼', '79,99 ₼']);
      expect(formatMoney(p.price)).toBe('64,99 ₼'); // catalog card and cart are right in both modes
    });

    it(`BUG-CART-03 [${mode}] subtotal not refreshed after «+»`, async () => {
      const t = await bugTenant(app, 'BUG-CART-03', mode);
      const f = await features(t);
      const a = await loginAs(app, t, 'aysel');
      const h = { 'x-lab-tenant': a.tenantToken, authorization: `Bearer ${a.buyerToken}` };
      const before = json(await app.inject({ method: 'POST', url: '/api/lab/cart/items', headers: h, payload: { productId: 'FM-1001', quantity: 1 } }));
      const after = json(await app.inject({ method: 'PATCH', url: '/api/lab/cart/items/FM-1001', headers: h, payload: { quantity: 2 } }));
      const shown = mergeCartAfterQuantityChange(before, after, f);
      expect(shown.items[0]).toMatchObject({ quantity: 2, lineTotal: '49.80' });
      expect([shown.subtotal, shown.total]).toEqual(mode === 'on' ? ['24.90', '24.90'] : ['49.80', '49.80']);
      // after F5 the page loads GET /cart — right in both modes
      expect(json(await app.inject({ method: 'GET', url: '/api/lab/cart', headers: h })).subtotal).toBe('49.80');
    });

    it(`BUG-CART-13 [${mode}] 360 px: promo block wider than the screen (1.1)`, async () => {
      const f = await features(await bugTenant(app, 'BUG-CART-13', mode));
      expect(promoBlockStyle(f)).toEqual(mode === 'on' ? { minWidth: '400px' } : {});
    });
  }
});
