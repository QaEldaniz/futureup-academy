import { bug } from '@futureup/lab-bugs';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { OrderStatus, Prisma } from '../db.js';
import { orderDto, orderInclude } from '../lib/dto.js';
import { ApiError, badRequest, conflict, notFound, unprocessable } from '../lib/errors.js';
import { langOf, pick } from '../lib/i18n.js';
import { fromQ, qToDecimalString, toQ } from '../lib/money.js';
import { RULES } from '../seed/data.js';
import { cartTotals, getCart, promoLines } from '../services/cart.js';
import { assertSlot, quoteDelivery } from '../services/delivery.js';
import { validatePromo } from '../services/promo.js';
import { BUYER_SECURITY, errors, langQuery } from '../schemas.js';

interface CheckoutBody {
  districtId: string;
  street: string;
  apartment?: string;
  comment?: string;
  slot: { date: string; window: string };
  paymentMethod?: 'card';
  card: { number: string; expiry: string; cvv: string; holder?: string };
}

/** ORD-15: test cards. Only these are accepted on the stand ("real cards are not accepted"). */
const APPROVED_CARDS = new Set(['4111111111111111', '5555555555554444']);
const DECLINED_CARD = '4000000000000002';

export function luhnValid(num: string): boolean {
  const digits = num.replace(/\s+/g, '');
  if (!/^\d{13,19}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/** REQ-ORD-3: fulfilment flow used by the simulation endpoint. */
const NEXT_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  paid: 'assembling',
  assembling: 'delivering',
  delivering: 'delivered',
};

function orderWhere(request: FastifyRequest<{ Params: { id: string } }>): Prisma.OrderWhereInput {
  const { tenant, buyerId } = request.lab!;
  const id = request.params.id;
  // Tenant + owner in every lookup: someone else's order is "not found", never "forbidden".
  return /^\d{1,9}$/.test(id) ? { tenantId: tenant.id, userId: buyerId!, number: Number(id) } : { tenantId: tenant.id, userId: buyerId!, id };
}

const idParam = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', minLength: 1, maxLength: 64, description: 'Order id (uuid) or number (1001)' } },
} as const;

export async function orderRoutes(app: FastifyInstance) {
  app.post<{ Body: CheckoutBody; Querystring: { lang?: string } }>('/', {
    config: { auth: true },
    schema: {
      tags: ['Orders'],
      summary: 'Checkout: create an order from my cart',
      description: [
        'Creates the order and pays it with a test card in one step (the separate pay step of SRS API-29 comes later).',
        'Validates stock, promo (PROMO-10), minimum order 10.00 AZN after discount (CART-7), weight ≤ 30 kg, district and slot (DLV-11).',
        'Test cards (ORD-15): `4111 1111 1111 1111`, `5555 5555 5555 4444` → approved, status `paid`; `4000 0000 0000 0002` → 402 declined.',
        'Other Luhn-valid numbers → 422 CARD_NOT_TEST; invalid numbers → 400 CARD_INVALID. Honours X-Test-Now on stage.',
      ].join('\n'),
      security: BUYER_SECURITY,
      querystring: { type: 'object', properties: { ...langQuery } },
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['districtId', 'street', 'slot', 'card'],
        properties: {
          districtId: { type: 'string', minLength: 1 },
          street: { type: 'string', minLength: 3, maxLength: 120, examples: ['Nizami küç. 10'] },
          apartment: { type: 'string', maxLength: 20 },
          comment: { type: 'string', maxLength: 300 },
          slot: {
            type: 'object',
            additionalProperties: false,
            required: ['date', 'window'],
            properties: { date: { type: 'string', format: 'date' }, window: { type: 'string', examples: ['13:00-16:00'] } },
          },
          paymentMethod: { type: 'string', enum: ['card'], default: 'card' },
          card: {
            type: 'object',
            additionalProperties: false,
            required: ['number', 'expiry', 'cvv'],
            properties: {
              number: { type: 'string', minLength: 12, maxLength: 23, examples: ['4111 1111 1111 1111'] },
              expiry: { type: 'string', pattern: '^(0[1-9]|1[0-2])/\\d{2}$', examples: ['12/29'] },
              cvv: { type: 'string', pattern: '^\\d{3}$' },
              holder: { type: 'string', maxLength: 60 },
            },
          },
        },
      },
      response: { 201: { $ref: 'Order#' }, ...errors(400, 401, 402, 409, 422) },
    },
    handler: async (request, reply) => {
      const { tenant, buyerId, now } = request.lab!;
      const userId = buyerId!;
      const lang = langOf(request.query, request.headers['accept-language']);
      const b = request.body;

      // ---- card checks that need no DB
      const digits = b.card.number.replace(/\s+/g, '');
      if (!luhnValid(digits)) throw badRequest('CARD_INVALID', 'Card number is invalid', 'card.number');
      const [mm, yy] = b.card.expiry.split('/').map(Number);
      const expEnd = new Date(Date.UTC(2000 + yy, mm, 1)); // first day after the expiry month
      if (expEnd <= now) throw unprocessable('CARD_EXPIRED', 'Card has expired', 'card.expiry');
      if (digits === DECLINED_CARD) throw new ApiError(402, 'PAYMENT_DECLINED', 'Payment declined by the bank (test card)', 'card.number');
      if (!APPROVED_CARDS.has(digits)) throw unprocessable('CARD_NOT_TEST', 'Only test cards are accepted on the training stand', 'card.number');
      const cardLast4 = digits.slice(-4);

      const order = await app.prisma.$transaction(
        async (tx) => {
          const cart = await getCart(tx, tenant.id, userId);
          if (!cart.items.length) throw unprocessable('CART_EMPTY', 'Cart is empty');
          for (const item of cart.items) {
            const available = item.product.stock?.quantity ?? 0;
            if (!item.product.isActive || available < item.quantity) {
              throw conflict('OUT_OF_STOCK', `Only ${available} unit(s) of ${item.product.sku} left`, 'items');
            }
          }
          const totals = await cartTotals(tx, cart, tenant.id, userId, now);
          let discount = 0;
          if (cart.promoCode) {
            // At checkout an inapplicable promo is an error (the cart only warns).
            discount = await validatePromo(tx, { tenantId: tenant.id, userId, promo: cart.promoCode, lines: promoLines(cart), now });
          }
          const afterDiscount = totals.subtotal - discount;
          if (afterDiscount < RULES.minOrder * 100) {
            throw unprocessable('MIN_ORDER_NOT_REACHED', `Minimum order is ${RULES.minOrder} AZN after discount`);
          }
          const delivery = await quoteDelivery(tx, {
            tenantId: tenant.id,
            districtId: b.districtId,
            weightKg: totals.weightKg,
            subtotal: totals.subtotal,
            discount,
          });
          if (!delivery.deliverable) throw unprocessable('OVERWEIGHT', `Orders heavier than ${RULES.maxWeightKg} kg are not delivered by courier`);
          await assertSlot(tx, { tenantId: tenant.id, zone: delivery.zone, now, slot: b.slot });
          const total = afterDiscount + delivery.fee;

          // Stock: conditional decrement — two buyers cannot both take the last unit.
          for (const item of cart.items) {
            const { count } = await tx.stock.updateMany({
              where: { tenantId: tenant.id, productId: item.productId, quantity: { gte: item.quantity } },
              data: { quantity: { decrement: item.quantity } },
            });
            if (!count) throw conflict('OUT_OF_STOCK', `${item.product.sku} was just sold out`, 'items');
          }

          const { orderSeq } = await tx.tenant.update({ where: { id: tenant.id }, data: { orderSeq: { increment: 1 } }, select: { orderSeq: true } });
          const status: OrderStatus = 'paid';
          const created = await tx.order.create({
            data: {
              tenantId: tenant.id,
              number: orderSeq,
              userId,
              status,
              districtId: b.districtId,
              zone: delivery.zone,
              street: b.street.trim(),
              apartment: b.apartment?.trim() || null,
              comment: b.comment?.trim() || null,
              slotDate: b.slot.date,
              slotWindow: b.slot.window,
              promoCode: cart.promoCode?.code ?? null,
              subtotal: qToDecimalString(totals.subtotal),
              discount: qToDecimalString(discount),
              deliveryFee: qToDecimalString(delivery.fee),
              total: qToDecimalString(total),
              weightKg: totals.weightKg,
              items: {
                create: cart.items.map((i) => ({
                  tenantId: tenant.id,
                  productId: i.productId,
                  sku: i.product.sku,
                  name: pick(i.product, 'name', lang),
                  unitPrice: i.product.price,
                  quantity: i.quantity,
                  lineTotal: qToDecimalString(toQ(i.product.price) * i.quantity),
                })),
              },
              history: {
                create: [
                  { tenantId: tenant.id, fromStatus: null, toStatus: 'created' },
                  { tenantId: tenant.id, fromStatus: 'created' as const, toStatus: 'paid' as const, reason: 'card payment approved' },
                ],
              },
              payments: {
                create: {
                  tenantId: tenant.id,
                  method: 'card',
                  status: 'paid',
                  amount: qToDecimalString(total),
                  cardLast4,
                },
              },
            },
          });
          // PROMO-7: usage is counted when the order becomes paid (here: immediately).
          if (cart.promoCode) {
            await tx.promoRedemption.create({
              data: { tenantId: tenant.id, promoCodeId: cart.promoCode.id, userId, orderId: created.id, discount: qToDecimalString(discount) },
            });
            await tx.promoCode.update({ where: { id: cart.promoCode.id }, data: { usedCount: { increment: 1 } } });
          }
          await tx.cartItem.deleteMany({ where: { cartId: cart.id, tenantId: tenant.id } });
          await tx.cart.update({ where: { id: cart.id }, data: { promoCodeId: null } });
          return tx.order.findUniqueOrThrow({ where: { id: created.id }, include: orderInclude });
        },
        { timeout: 15_000 },
      );
      reply.status(201);
      return orderDto(order, lang);
    },
  });

  app.get<{ Querystring: { page: number; limit: number; status?: OrderStatus } }>('/', {
    config: { auth: true },
    schema: {
      tags: ['Orders'],
      summary: 'My orders (newest first)',
      security: BUYER_SECURITY,
      querystring: {
        type: 'object',
        additionalProperties: false,
        properties: {
          page: { type: 'integer', minimum: 1, default: 1 },
          limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 },
          status: { type: 'string', enum: ['created', 'paid', 'assembling', 'delivering', 'delivered', 'cancelled', 'refunded'] },
          ...langQuery,
        },
      },
      response: { 200: { $ref: 'OrderPage#' }, ...errors(400, 401) },
    },
    handler: async (request) => {
      const { tenant, buyerId } = request.lab!;
      const { page, limit, status } = request.query;
      const where: Prisma.OrderWhereInput = { tenantId: tenant.id, userId: buyerId!, ...(status ? { status } : {}) };
      const [total, rows] = await Promise.all([
        app.prisma.order.count({ where }),
        app.prisma.order.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (page - 1) * limit,
          take: limit,
          include: { items: { select: { quantity: true } } },
        }),
      ]);
      return {
        items: rows.map((o) => ({
          id: o.id,
          number: o.number,
          status: o.status,
          total: fromQ(toQ(o.total)),
          itemsCount: o.items.reduce((s, i) => s + i.quantity, 0),
          createdAt: o.createdAt,
        })),
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      };
    },
  });

  app.get<{ Params: { id: string }; Querystring: { lang?: string } }>('/:id', {
    config: { auth: true },
    schema: {
      tags: ['Orders'],
      summary: 'Order card',
      security: BUYER_SECURITY,
      params: idParam,
      querystring: { type: 'object', properties: { ...langQuery } },
      response: { 200: { $ref: 'Order#' }, ...errors(401, 404) },
    },
    handler: async (request) => {
      const order = await app.prisma.order.findFirst({ where: orderWhere(request), include: orderInclude });
      if (!order) throw notFound('Order');
      return orderDto(order, langOf(request.query, request.headers['accept-language']));
    },
  });

  app.post<{ Params: { id: string }; Body: { reason?: string } | undefined; Querystring: { lang?: string } }>('/:id/cancel', {
    config: { auth: true },
    schema: {
      tags: ['Orders'],
      summary: 'Cancel an order',
      description:
        'ORD-4: the buyer can cancel in statuses created and paid. A paid order gets its payment refunded (ORD-5), ' +
        'stock is returned and the promo usage is given back (PROMO-7). Otherwise 409 ORDER_NOT_CANCELLABLE.',
      security: BUYER_SECURITY,
      params: idParam,
      querystring: { type: 'object', properties: { ...langQuery } },
      body: { type: 'object', nullable: true, additionalProperties: false, properties: { reason: { type: 'string', maxLength: 200 } } },
      response: { 200: { $ref: 'Order#' }, ...errors(401, 404, 409) },
    },
    handler: async (request) => {
      const { tenant } = request.lab!;
      const lang = langOf(request.query, request.headers['accept-language']);
      const order = await app.prisma.order.findFirst({ where: orderWhere(request), include: orderInclude });
      if (!order) throw notFound('Order');

      const cancellable: OrderStatus[] = ['created', 'paid'];
      // BUG-ORD-01: the buyer can also cancel orders that are being assembled or already on the way.
      if (bug('BUG-ORD-01')) cancellable.push('assembling', 'delivering');
      if (!cancellable.includes(order.status)) {
        throw conflict('ORDER_NOT_CANCELLABLE', `Order in status "${order.status}" cannot be cancelled`);
      }

      const updated = await app.prisma.$transaction(async (tx) => {
        const moved = await tx.order.updateMany({ where: { id: order.id, tenantId: tenant.id, status: order.status }, data: { status: 'cancelled' } });
        if (!moved.count) throw conflict('ORDER_CHANGED', 'Order status changed meanwhile, reload it');
        const paid = order.payments.find((p) => p.status === 'paid');
        if (paid) await tx.payment.update({ where: { id: paid.id }, data: { status: 'refunded' } });
        else await tx.payment.updateMany({ where: { orderId: order.id, tenantId: tenant.id, status: 'pending' }, data: { status: 'declined' } });
        for (const item of order.items) {
          await tx.stock.updateMany({ where: { tenantId: tenant.id, productId: item.productId }, data: { quantity: { increment: item.quantity } } });
        }
        // PROMO-7: a cancelled order gives the promo usage back.
        const redemptions = await tx.promoRedemption.findMany({ where: { tenantId: tenant.id, orderId: order.id } });
        for (const r of redemptions) {
          await tx.promoRedemption.delete({ where: { id: r.id } });
          await tx.promoCode.updateMany({ where: { id: r.promoCodeId, tenantId: tenant.id, usedCount: { gt: 0 } }, data: { usedCount: { decrement: 1 } } });
        }
        await tx.orderStatusHistory.create({
          data: {
            tenantId: tenant.id,
            orderId: order.id,
            fromStatus: order.status,
            toStatus: 'cancelled',
            reason: request.body?.reason?.trim() || (paid ? 'cancelled by buyer, payment refunded' : 'cancelled by buyer'),
          },
        });
        return tx.order.findUniqueOrThrow({ where: { id: order.id }, include: orderInclude });
      });
      return orderDto(updated, lang);
    },
  });

  app.post<{ Params: { id: string }; Querystring: { lang?: string } }>('/:id/advance', {
    config: { auth: true },
    schema: {
      tags: ['Orders'],
      summary: 'Simulation: move the order to the next fulfilment status',
      description:
        'Training helper that plays the seller and the courier: paid → assembling → delivering → delivered. ' +
        'Other statuses → 409 ORDER_FINAL. (The seller-admin API of SRS API-31 comes later.)',
      security: BUYER_SECURITY,
      params: idParam,
      querystring: { type: 'object', properties: { ...langQuery } },
      response: { 200: { $ref: 'Order#' }, ...errors(401, 404, 409) },
    },
    handler: async (request) => {
      const { tenant } = request.lab!;
      const order = await app.prisma.order.findFirst({ where: orderWhere(request), include: orderInclude });
      if (!order) throw notFound('Order');
      const next = NEXT_STATUS[order.status];
      if (!next) throw conflict('ORDER_FINAL', `Order in status "${order.status}" has no next status`);
      const updated = await app.prisma.$transaction(async (tx) => {
        const moved = await tx.order.updateMany({ where: { id: order.id, tenantId: tenant.id, status: order.status }, data: { status: next } });
        if (!moved.count) throw conflict('ORDER_CHANGED', 'Order status changed meanwhile, reload it');
        await tx.orderStatusHistory.create({ data: { tenantId: tenant.id, orderId: order.id, fromStatus: order.status, toStatus: next, reason: 'simulation' } });
        return tx.order.findUniqueOrThrow({ where: { id: order.id }, include: orderInclude });
      });
      return orderDto(updated, langOf(request.query, request.headers['accept-language']));
    },
  });
}
