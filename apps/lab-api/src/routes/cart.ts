import type { FastifyInstance, FastifyRequest } from 'fastify';
import { conflict, notFound, unprocessable } from '../lib/errors.js';
import { langOf } from '../lib/i18n.js';
import { RULES } from '../seed/data.js';
import { cartResponse, getCart, promoLines } from '../services/cart.js';
import { findPromo, validatePromo } from '../services/promo.js';
import { BUYER_SECURITY, errors, langQuery } from '../schemas.js';

const cartReply = { 200: { $ref: 'Cart#' } };
const productIdParam = {
  type: 'object',
  required: ['productId'],
  properties: { productId: { type: 'string', minLength: 1, maxLength: 64, description: 'Product id or SKU' } },
} as const;
const quantity = { type: 'integer', minimum: 1, maximum: RULES.maxQuantity, description: `1–${RULES.maxQuantity} units` } as const;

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
      security: BUYER_SECURITY,
      querystring: { type: 'object', properties: { ...langQuery } },
      response: { ...cartReply, ...errors(401) },
    },
    handler: async (request) => {
      const c = ctx(request);
      return cartResponse(app.prisma, c.tenantId, c.userId, c.lang, c.now);
    },
  });

  app.post<{ Body: { productId: string; quantity?: number } }>('/items', {
    config: { auth: true },
    schema: {
      tags: ['Cart'],
      summary: 'Add a product',
      description: 'Adds to the existing quantity of the line. The line total may not exceed 99 units or the stock.',
      security: BUYER_SECURITY,
      querystring: { type: 'object', properties: { ...langQuery } },
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['productId'],
        properties: { productId: { type: 'string', minLength: 1, maxLength: 64, description: 'Product id or SKU' }, quantity: { ...quantity, default: 1 } },
      },
      response: { ...cartReply, ...errors(400, 401, 404, 409, 422) },
    },
    handler: async (request) => {
      const c = ctx(request);
      const product = await findProduct(c.tenantId, request.body.productId);
      const cart = await getCart(app.prisma, c.tenantId, c.userId);
      const line = cart.items.find((i) => i.productId === product.id);
      const next = (line?.quantity ?? 0) + (request.body.quantity ?? 1);
      if (next > RULES.maxQuantity) throw unprocessable('QUANTITY_LIMIT', `At most ${RULES.maxQuantity} units per product`, 'quantity');
      const available = product.stock?.quantity ?? 0;
      if (next > available) throw conflict('OUT_OF_STOCK', `Only ${available} unit(s) in stock`, 'quantity');
      await app.prisma.cartItem.upsert({
        where: { cartId_productId: { cartId: cart.id, productId: product.id } },
        create: { tenantId: c.tenantId, cartId: cart.id, productId: product.id, quantity: next },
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
      security: BUYER_SECURITY,
      params: productIdParam,
      querystring: { type: 'object', properties: { ...langQuery } },
      body: { type: 'object', additionalProperties: false, required: ['quantity'], properties: { quantity } },
      response: { ...cartReply, ...errors(400, 401, 404, 409) },
    },
    handler: async (request) => {
      const c = ctx(request);
      const product = await findProduct(c.tenantId, request.params.productId);
      const cart = await getCart(app.prisma, c.tenantId, c.userId);
      const line = cart.items.find((i) => i.productId === product.id);
      if (!line) throw notFound('Cart line');
      const available = product.stock?.quantity ?? 0;
      if (request.body.quantity > available) throw conflict('OUT_OF_STOCK', `Only ${available} unit(s) in stock`, 'quantity');
      await app.prisma.cartItem.update({ where: { id: line.id }, data: { quantity: request.body.quantity } });
      return cartResponse(app.prisma, c.tenantId, c.userId, c.lang, c.now);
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
        app.prisma.cart.update({ where: { id: cart.id }, data: { promoCodeId: null } }),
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
        'PROMO-1…10. One promo per cart (a new one replaces the old). Case-insensitive. Errors: PROMO_NOT_FOUND (404); ' +
        'PROMO_INACTIVE, PROMO_EXPIRED, PROMO_NO_ELIGIBLE_ITEMS, PROMO_MIN_ORDER, PROMO_FIRST_ORDER_ONLY, PROMO_USER_LIMIT, PROMO_USAGE_LIMIT, CART_EMPTY (422).',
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
      const cart = await getCart(app.prisma, c.tenantId, c.userId);
      if (!cart.items.length) throw unprocessable('CART_EMPTY', 'Add products before applying a promo code', 'code');
      const promo = await findPromo(app.prisma, c.tenantId, request.body.code);
      await validatePromo(app.prisma, { tenantId: c.tenantId, userId: c.userId, promo, lines: promoLines(cart), now: c.now });
      await app.prisma.cart.update({ where: { id: cart.id }, data: { promoCodeId: promo.id } });
      return cartResponse(app.prisma, c.tenantId, c.userId, c.lang, c.now);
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
      await app.prisma.cart.update({ where: { id: cart.id }, data: { promoCodeId: null } });
      return cartResponse(app.prisma, c.tenantId, c.userId, c.lang, c.now);
    },
  });
}
