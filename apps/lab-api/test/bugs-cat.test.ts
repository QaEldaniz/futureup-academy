import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { json, makeApp, type Session } from './helpers';
import { bugTenant, MODES } from './bug-harness';

/**
 * M2 Catalog + M14 list contract: BUG-CAT-03, 04, 05, BUG-API-02 (CAT-02 / CAT-07 — bugs.test.ts;
 * CAT-01 / CAT-06 are storefront bugs — ui-features.test.ts).
 */
let app: FastifyInstance;
beforeAll(async () => {
  app = await makeApp();
});
afterAll(async () => {
  await app.close();
});

const list = (s: Session, qs: string) =>
  app.inject({ method: 'GET', url: `/api/lab/products?${qs}`, headers: { 'x-lab-tenant': s.tenantToken, 'accept-language': 'ru' } });

describe('M2 catalog bugs', () => {
  for (const mode of MODES) {
    it(`BUG-CAT-03 [${mode}] price «от 20 до 20» misses the 20,00 ₼ thermos (1.1)`, async () => {
      const s = await bugTenant(app, 'BUG-CAT-03', mode);
      const res = json(await list(s, 'category=sports&priceMin=20&priceMax=20&limit=100'));
      const around = json(await list(s, 'category=sports&priceMin=19.99&priceMax=20.01&limit=100'));
      expect(around.items.map((p: { sku: string }) => p.sku)).toContain('FM-1013');
      if (mode === 'on') {
        expect(res.total).toBe(0);
        expect(res.items).toEqual([]);
      } else {
        expect(res.items.map((p: { sku: string; price: string }) => [p.sku, p.price])).toContainEqual(['FM-1013', '20.00']);
      }
      // «от 25 до 20» → MSG-19 in both modes
      const bad = await list(s, 'priceMin=25&priceMax=20');
      expect(bad.statusCode).toBe(400);
      expect(json(bad).error.message).toBe('Минимальная цена не может быть больше максимальной');
    });

    it(`BUG-CAT-04 [${mode}] search for one character «a» (fixed in 1.2)`, async () => {
      const s = await bugTenant(app, 'BUG-CAT-04', mode);
      const res = await list(s, 'q=a');
      const spaces = await list(s, `q=${encodeURIComponent('  ')}`);
      expect(spaces.statusCode).toBe(400);
      expect((await list(s, `q=${encodeURIComponent('ça')}`)).statusCode).toBe(200);
      if (mode === 'on') {
        expect(res.statusCode).toBe(200);
        expect(json(res).total).toBeGreaterThan(200); // «почти весь каталог»
      } else {
        expect(res.statusCode).toBe(400);
        expect(json(res).error).toMatchObject({ code: 'QUERY_TOO_SHORT', message: 'Введите минимум 2 символа', field: 'q' });
      }
    });

    it(`BUG-CAT-05 [${mode}] search without results «velosiped123»`, async () => {
      const s = await bugTenant(app, 'BUG-CAT-05', mode);
      const res = json(await list(s, 'q=velosiped123'));
      expect(res.total).toBe(0);
      if (mode === 'on') {
        expect(res.popular).toBeUndefined();
        expect(res.message).toBeUndefined();
      } else {
        expect(res.message).toBe('По запросу «velosiped123» ничего не найдено');
        expect(res.popular).toHaveLength(8);
      }
      // «velosiped» finds FM-1007 in both modes
      expect(json(await list(s, 'q=velosiped')).items.map((p: { sku: string }) => p.sku)).toContain('FM-1007');
    });
  }
});

describe('M14 list contract', () => {
  for (const mode of MODES) {
    it(`BUG-API-02 [${mode}] GET /products?limit=0 and limit=-1`, async () => {
      const s = await bugTenant(app, 'BUG-API-02', mode);
      const zero = await list(s, 'limit=0');
      const negative = await list(s, 'limit=-1');
      const over = await list(s, 'limit=101');
      expect(over.statusCode).toBe(400);
      expect((await list(s, '')).statusCode).toBe(200);
      expect(json(await list(s, '')).items).toHaveLength(24);
      if (mode === 'on') {
        expect(zero.statusCode).toBe(200);
        expect(json(zero).items).toHaveLength(json(zero).total);
        expect(json(zero).total).toBe(300);
        expect(negative.statusCode).toBe(200);
        expect(json(negative).items).toHaveLength(300);
      } else {
        expect(zero.statusCode).toBe(400);
        expect(json(zero).error).toMatchObject({ code: 'VALIDATION_ERROR', field: 'limit' });
        expect(negative.statusCode).toBe(400);
      }
    });
  }
});
