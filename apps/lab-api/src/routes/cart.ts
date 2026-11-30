import { bug } from '@futureup/lab-bugs';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { logEvent } from '../lib/log.js';
import { availableOf } from '../lib/dto.js';
import { ApiError, msgError, notFound } from '../lib/errors.js';
import { langOf } from '../lib/i18n.js';
import { msg } from '../lib/messages.js';
import { qToDecimalString } from '../lib/money.js';
import { sleep } from '../lib/time.js';
import { RULES } from '../seed/data.js';
import { cartResponse, cartUnitPrice, getCart, linesOf, promoLinesOf } from '../services/cart.js';
import { findPromo, validatePromo } from '../services/promo.js';
import { BUYER_SECURITY, errors, langQuery } from '../schemas.js';

const cartReply = { 200: { $ref: 'Cart#' } };
const productIdParam = {
  type: 'object',
  required: ['productId'],
  properties: { productId: { type: 'string', minLength: 1, maxLength: 64, description: 'Product id or SKU' } },
} as const;

/** CART-2: at most 99 units of one product. BUG-CART-01: only the 3-digit input limit (999) is left. */
const maxQuantity = () => (bug('BUG-CART-01') ? 999 : RULES.maxQuantity);
/** CART-3. */
const MAX_LINES = 50;

function ctx(request: FastifyRequest) {
  const { tenant, buyerId } = request.lab!;
  return { tenantId: tenant.id, userId: buyerId!, now: request.lab!.now, lang: langOf(request.query, request.headers['accept-language']) };
}

export async function cartRoutes(app: FastifyInstance) {
  const findProduct = async (tenantId: string, idOrSku: string) => {
    const isSku = /^FM-\d+$/i.test(idOrSku);
    const product = await app.prisma.product.findFirst({
      where: isSku ? { tenantId, sku: idOrSku.toUpperCase() } : { tenantId, id: idOrSku },
      include: { stock: true },
    });
    if (!product || !product.isActive) throw notFound('Product');
    return product;
  };

  app.get('/', {
    config: { auth: true },
    schema: {
      tags: ['Cart'],
      summary: 'My cart',
      description:
        'CART-4…CART-11. Totals are recomputed on every request: `subtotal`, `discount` (promo), `total` = items after discount; ' +
        'delivery is calculated at checkout. `canCheckout` / `minOrderMessage` — minimum order 10.00 after discount (CART-7, MSG-21). ' +
        '`warnings`: price changed (MSG-35), out of stock (MSG-20), promo removed (PROMO-10).',
      security: BUYER_SECURITY,
      querystring: { type: 'object', properties: { ...langQuery } },
      response: { ...cartReply, ...errors(401) },
    },
    handler: async (request) => {
      const c = ctx(request);
      return cartResponse(app.prisma, c.tenantId, c.userId, c.lang, c.now);
    },
  });

  app.post<{ Body: { productId?: string; quantity?: number } }>('/items', {
    config: { auth: true },
    schema: {
      tags: ['Cart'],
      summary: 'Add a product',
      description:
        'API-22 `{"productId": "FM-1001", "quantity": 2}` (id or SKU). Adds to the line. Missing fields → 422 VALIDATION_ERROR with `fields`; ' +
        'more than 99 units of a product → 422 MSG-42; more than available → 409 MSG-20; more than 50 different products → 422 MSG-40.',
      security: BUYER_SECURITY,
      querystring: { type: 'object', properties: { ...langQuery } },
      body: {
        type: 'object',
        additionalProperties: false,
        properties: {
          productId: { type: 'string', maxLength: 64, description: 'Product id or SKU' },
          quantity: { type: 'integer', description: 'Units to add (1–99)' },
        },
      },
      response: { ...cartReply, ...errors(400, 401, 404, 409, 422) },
    },
    handler: async (request, reply) => {
      const c = ctx(request);
      const body = request.body ?? {};
      if (bug('BUG-API-03') && (body.productId === undefined || body.quantity === undefined)) {
        // BUG-API-03 (1.1): the route schema was dropped and the service dereferences a product that was never loaded.
        try {
          const product = (undefined as unknown as { id: string } | undefined)!;
          void product.id;
        } catch (err) {
          const e = err as Error;
          request.log.error({ err: e }, 'unhandled error');
          logEvent(request, 'ERROR', `${e.message}\n${(e.stack ?? '').split('\n').slice(1, 5).join('\n')}`);
          request.labErrorCode = 'INTERNAL_ERROR';
          return reply.status(500).send({ statusCode: 500, error: 'Internal Server Error', message: e.message });
        }
      }
      const fields: Record<string, { msg: 'MSG-1' }> = {};
      if (!body.productId) fields.productId = { msg: 'MSG-1' };
      if (body.quantity === undefined) fields.quantity = { msg: 'MSG-1' };
      if (Object.keys(fields).length) {
        throw new ApiError(422, 'VALIDATION_ERROR', `Required: ${Object.keys(fields).join(', ')}`, Object.keys(fields)[0]).withText('MSG-1').withFields(fields);
      }
      const qty = body.quantity!;
      if (qty < 1) throw new ApiError(422, 'VALIDATION_ERROR', 'quantity must be at least 1', 'quantity');
      const product = await findProduct(c.tenantId, body.productId!);
      const cart = await getCart(app.prisma, c.tenantId, c.userId);
      const line = cart.items.find((i) => i.productId === product.id);
      if (!line && cart.items.length >= MAX_LINES) throw msgError(422, 'CART_LINES_LIMIT', 'MSG-40', 'productId');
      const next = (line?.quantity ?? 0) + qty;
      if (next > maxQuantity()) throw msgError(422, 'QUANTITY_LIMIT', 'MSG-42', 'quantity');
      const available = availableOf(product);
      if (next > available) throw msgError(409, 'OUT_OF_STOCK', 'MSG-20', 'quantity', { n: available });
      const seenPrice = qToDecimalString(cartUnitPrice(product));
      await app.prisma.cartItem.upsert({
        where: { cartId_productId: { cartId: cart.id, productId: product.id } },
        create: { tenantId: c.tenantId, cartId: cart.id, productId: product.id, quantity: next, seenPrice },
        update: { quantity: next },
      });
      return cartResponse(app.prisma, c.tenantId, c.userId, c.lang, c.now);
    },
  });

  app.patch<{ Params: { productId: string }; Body: { quantity: number } }>('/items/:productId', {
    config: { auth: true },
    schema: {
      tags: ['Cart'],
      summary: 'Change quantity of a line',
      description:
        'CART-2: the value is corrected to the closest allowed one — below 1 → 1; above 99 → 99 with warning MSG-42; ' +
        'above the available stock → available with warning MSG-20. The warning comes in `warnings`.',
      security: BUYER_SECURITY,
      params: productIdParam,
      querystring: { type: 'object', properties: { ...langQuery } },
      body: { type: 'object', additionalProperties: false, required: ['quantity'], properties: { quantity: { type: 'integer', maximum: 9999 } } },
      response: { ...cartReply, ...errors(400, 401, 404, 409, 422) },
    },
    handler: async (request) => {
      const c = ctx(request);
      const product = await findProduct(c.tenantId, request.params.productId);
      const cart = await getCart(app.prisma, c.tenantId, c.userId);
      const line = cart.items.find((i) => i.productId === product.id);
      if (!line) throw notFound('Cart line');
      let qty = Math.max(1, request.body.quantity);
      const notes: Array<{ code: string; message: string; productId: string }> = [];
      if (qty > 999) throw new ApiError(422, 'VALIDATION_ERROR', 'quantity has at most 3 digits', 'quantity');
      if (qty > maxQuantity()) {
        qty = maxQuantity();
        notes.push({ code: 'QUANTITY_LIMIT', message: msg('MSG-42', c.lang), productId: product.id });
      }
      const available = availableOf(product);
      if (qty > available) {
        qty = Math.max(1, available);
        notes.push({ code: 'OUT_OF_STOCK', message: msg('MSG-20', c.lang, { n: available }), productId: product.id });
      }
      await app.prisma.cartItem.update({ where: { id: line.id }, data: { quantity: qty } });
      const res = await cartResponse(app.prisma, c.tenantId, c.userId, c.lang, c.now);
      return { ...res, warnings: [...notes, ...res.warnings] };
    },
  });

  app.delete<{ Params: { productId: string } }>('/items/:productId', {
    config: { auth: true },
    schema: {
      tags: ['Cart'],
      summary: 'Remove a line',
      security: BUYER_SECURITY,
      params: productIdParam,
      querystring: { type: 'object', properties: { ...langQuery } },
      response: { ...cartReply, ...errors(401, 404) },
    },
    handler: async (request) => {
      const c = ctx(request);
      const product = await findProduct(c.tenantId, request.params.productId);
      const cart = await getCart(app.prisma, c.tenantId, c.userId);
      const { count } = await app.prisma.cartItem.deleteMany({ where: { cartId: cart.id, productId: product.id, tenantId: c.tenantId } });
      if (!count) throw notFound('Cart line');
      return cartResponse(app.prisma, c.tenantId, c.userId, c.lang, c.now);
    },
  });

  app.delete('/', {
    config: { auth: true },
    schema: {
      tags: ['Cart'],
      summary: 'Empty the cart (lines and promo)',
      security: BUYER_SECURITY,
      querystring: { type: 'object', properties: { ...langQuery } },
      response: { ...cartReply, ...errors(401) },
    },
    handler: async (request) => {
      const c = ctx(request);
      const cart = await getCart(app.prisma, c.tenantId, c.userId);
      await app.prisma.$transaction([
        app.prisma.cartItem.deleteMany({ where: { cartId: cart.id, tenantId: c.tenantId } }),
        app.prisma.cartPromo.deleteMany({ where: { cartId: cart.id, tenantId: c.tenantId } }),
      ]);
      return cartResponse(app.prisma, c.tenantId, c.userId, c.lang, c.now);
    },
  });

  app.post<{ Body: { code: string } }>('/promo', {
    config: { auth: true },
    schema: {
      tags: ['Cart'],
      summary: 'Apply a promo code',
      description:
        'PROMO-1…10, API-24. One promo per order: a new code replaces the old one (`notice`: MSG-37). Case-insensitive, spaces around ignored. ' +
        'Errors: 404 MSG-22; 422 MSG-23 expired, MSG-24 first order only, MSG-25 minimum, MSG-26 already used, MSG-27 limit, MSG-28 no eligible items.',
      security: BUYER_SECURITY,
      querystring: { type: 'object', properties: { ...langQuery } },
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['code'],
        properties: { code: { type: 'string', minLength: 1, maxLength: 32, examples: ['FIRST10'] } },
      },
      response: { ...cartReply, ...errors(400, 401, 404, 422) },
    },
    handler: async (request) => {
      const c = ctx(request);
      const raceProne = bug('BUG-CART-14');
      const stacking = bug('BUG-CART-06');
      const notice = await app.prisma.$transaction(
        async (tx) => {
          let cart = await getCart(tx, c.tenantId, c.userId);
          // PROMO-1 «применяется один раз независимо от числа запросов»: the cart row is locked for the whole check-and-insert.
          // BUG-CART-14: SELECT … then INSERT without the lock (and without a unique (cart, promo) key).
          if (!raceProne) {
            await tx.$queryRaw`SELECT id FROM carts WHERE id = ${cart.id} FOR UPDATE`;
            cart = await getCart(tx, c.tenantId, c.userId);
          }
          if (!cart.items.length) throw msgError(422, 'PROMO_NO_ELIGIBLE_ITEMS', 'MSG-28', 'code');
          const promo = await findPromo(tx, c.tenantId, request.body.code);
          if (cart.promos.some((p) => p.promoCodeId === promo.id)) return null; // same code again: nothing changes
          const discount = await validatePromo(tx, { tenantId: c.tenantId, userId: c.userId, promo, lines: promoLinesOf(linesOf(cart, c.lang)), now: c.now });
          if (raceProne) await sleep(250); // the "slow network" window between the check and the insert
          let replaced: string | null = null;
          // BUG-CART-06: applyPromo pushes to the list instead of replacing the previous code.
          if (!stacking && cart.promos.length) {
            replaced = cart.promos.map((p) => p.promoCode.code).join(', ');
            await tx.cartPromo.deleteMany({ where: { cartId: cart.id, tenantId: c.tenantId } });
          }
          await tx.cartPromo.create({ data: { tenantId: c.tenantId, cartId: cart.id, promoCodeId: promo.id, discount: qToDecimalString(discount) } });
          return replaced ? msg('MSG-37', c.lang, { old: replaced, new: promo.code }) : null;
        },
        { timeout: 15_000 },
      );
      return cartResponse(app.prisma, c.tenantId, c.userId, c.lang, c.now, notice);
    },
  });

  app.delete('/promo', {
    config: { auth: true },
    schema: {
      tags: ['Cart'],
      summary: 'Remove the promo code',
      security: BUYER_SECURITY,
      querystring: { type: 'object', properties: { ...langQuery } },
      response: { ...cartReply, ...errors(401) },
    },
    handler: async (request) => {
      const c = ctx(request);
      const cart = await getCart(app.prisma, c.tenantId, c.userId);
      await app.prisma.cartPromo.deleteMany({ where: { cartId: cart.id, tenantId: c.tenantId } });
      return cartResponse(app.prisma, c.tenantId, c.userId, c.lang, c.now);
    },
  });
}
