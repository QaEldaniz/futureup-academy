import { bug } from '@futureup/lab-bugs';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { OrderStatus, Prisma } from '../db.js';
import { orderDto, orderInclude, shownTotal } from '../lib/dto.js';
import { conflict, msgError, notFound } from '../lib/errors.js';
import { langOf } from '../lib/i18n.js';
import { fromQ } from '../lib/money.js';
import { isoBaku } from '../lib/time.js';
import { cancelOrder, checkoutTotals, findOrder, payOrder, placeOrder, type CardInput, type CheckoutInput } from '../services/orders.js';
import { BUYER_SECURITY, errors, langQuery } from '../schemas.js';

/** Simulation of the warehouse and the courier (training helper). */
const NEXT_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  paid: 'assembling',
  assembling: 'delivering',
  delivering: 'delivered',
};

/** Order by uuid or by number (FM-20261201-0001). */
function idWhere(tenantId: string, id: string): Prisma.OrderWhereInput {
  return /^FM-\d{8}-\d{4}$/i.test(id) ? { tenantId, number: id.toUpperCase() } : { tenantId, id };
}

/** Tenant + owner in every lookup: someone else's order is "not found", never "forbidden" (ORD-14). */
function ownWhere(request: FastifyRequest<{ Params: { id: string } }>): Prisma.OrderWhereInput {
  const { tenant, buyerId } = request.lab!;
  return { ...idWhere(tenant.id, request.params.id), userId: buyerId! };
}

const idParam = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', minLength: 1, maxLength: 64, description: 'Order id (uuid) or number (FM-20261201-0001)' } },
} as const;

const checkoutBody = {
  type: 'object',
  additionalProperties: false,
  properties: {
    deliveryMethod: { type: 'string', enum: ['courier', 'pickup'], default: 'courier', description: 'DLV-1: courier or pickup (Nəsimi, 28 May küç. 15)' },
    districtId: { type: 'string', minLength: 1, description: 'District id or code (courier)' },
    street: { type: 'string', maxLength: 120, examples: ['Nizami küç.'] },
    house: { type: 'string', maxLength: 20, examples: ['10'] },
    apartment: { type: 'string', maxLength: 20 },
    comment: { type: 'string', maxLength: 1000, description: 'DLV-4: up to 200 characters' },
    slot: {
      type: 'object',
      nullable: true,
      additionalProperties: false,
      properties: { date: { type: 'string', format: 'date' }, window: { type: 'string', examples: ['12:00-14:00'] } },
    },
    recipient: {
      type: 'object',
      additionalProperties: false,
      description: 'DLV-3: defaults to the profile',
      properties: { name: { type: 'string', maxLength: 120 }, phone: { type: 'string', maxLength: 40, examples: ['0501234567'] } },
    },
    items: {
      type: 'array',
      maxItems: 100,
      description: 'Echo of the cart sent by the storefront. Ignored: prices are always taken from the catalog (ORD-11).',
      items: {
        type: 'object',
        properties: { productId: { type: ['string', 'integer'] }, quantity: { type: 'integer' }, unitPrice: { type: ['string', 'number'] } },
      },
    },
  },
} as const;

export async function orderRoutes(app: FastifyInstance) {
  const ctxOf = (request: FastifyRequest) => {
    const { tenant, buyerId, now } = request.lab!;
    return { tenantId: tenant.id, userId: buyerId!, now, lang: langOf(request.query, request.headers['accept-language']) };
  };

  app.post<{ Body: CheckoutInput; Querystring: { lang?: string } }>('/preview', {
    config: { auth: true },
    schema: {
      tags: ['Orders'],
      summary: 'Checkout step «Доставка» → «Далее»: validate and compute the totals',
      description: 'DLV-6, CART-6: checks the delivery step (method, address, slot, recipient) and returns the 4 lines of «Итого». Nothing is created.',
      security: BUYER_SECURITY,
      querystring: { type: 'object', properties: { ...langQuery } },
      body: checkoutBody,
      response: { ...errors(400, 401, 409, 422) },
    },
    handler: async (request) => {
      const t = await checkoutTotals(app.prisma, ctxOf(request), request.body ?? {});
      return {
        subtotal: fromQ(t.state.subtotal),
        discount: fromQ(t.state.discount),
        deliveryFee: fromQ(t.fee),
        total: fromQ(t.total),
        deliveryMethod: t.method,
        zone: t.zone,
        recipient: { name: t.recipientName, phone: t.recipientPhone },
        promos: t.state.promos.map((p) => ({ code: p.code, discount: fromQ(p.discount) })),
      };
    },
  });

  app.post<{ Body: CheckoutInput; Querystring: { lang?: string } }>('/', {
    config: { auth: true },
    schema: {
      tags: ['Orders'],
      summary: 'Create an order from my cart (status created, goods reserved)',
      description: [
        'API-27. Validates stock (409 MSG-31), promo (PROMO-10), minimum order 10.00 after discount (422 MSG-21), weight ≤ 30 kg (422 MSG-29), ',
        'slot (MSG-30, DLV-11) and recipient phone (MSG-5). Prices, discounts and delivery are computed by the server (ORD-11).',
        'The order is `created`; pay it within 15 minutes with `POST /orders/{id}/pay` (ORD-8), otherwise it is cancelled (MSG-32).',
      ].join('\n'),
      security: BUYER_SECURITY,
      querystring: { type: 'object', properties: { ...langQuery } },
      body: checkoutBody,
      response: { 201: { $ref: 'Order#' }, ...errors(400, 401, 409, 422) },
    },
    handler: async (request, reply) => {
      const c = ctxOf(request);
      const order = await placeOrder(app.prisma, c, request.body ?? {});
      reply.status(201);
      return orderDto(order, c.lang);
    },
  });

  app.post<{ Params: { id: string }; Body: CardInput; Querystring: { lang?: string } }>('/:id/pay', {
    config: { auth: true },
    schema: {
      tags: ['Orders'],
      summary: 'Pay the order with a test card',
      description:
        'API-29, ORD-15/16. Test cards: `4111 1111 1111 1111`, `5555 5555 5555 4444` → 200 `paid`; `4000 0000 0000 0002` → 402 MSG-33, ' +
        'the order stays `created` and can be paid with another card. Other Luhn-valid numbers → 422 CARD_NOT_TEST; invalid → 400. ' +
        'An order that is already paid or cancelled → 409 (ORD-16); unpaid for 15 minutes → 409 MSG-32 (ORD-8).',
      security: BUYER_SECURITY,
      params: idParam,
      querystring: { type: 'object', properties: { ...langQuery } },
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['cardNumber', 'expiry', 'cvv'],
        properties: {
          cardNumber: { type: 'string', minLength: 12, maxLength: 23, examples: ['4111 1111 1111 1111'] },
          expiry: { type: 'string', maxLength: 5, examples: ['12/28'] },
          cvv: { type: 'string', maxLength: 4, examples: ['123'] },
          holder: { type: 'string', maxLength: 60 },
        },
      },
      response: { 200: { $ref: 'Order#' }, ...errors(400, 401, 402, 404, 409, 422) },
    },
    handler: async (request) => {
      const order = await findOrder(app.prisma, ownWhere(request));
      const paid = await payOrder(app.prisma, request, order, request.body);
      return orderDto(paid, ctxOf(request).lang);
    },
  });

  app.get<{ Querystring: { page: number; limit: number; status?: OrderStatus } }>('/', {
    config: { auth: true },
    schema: {
      tags: ['Orders'],
      summary: 'My orders (newest first)',
      description: 'ORD-9: newest first by creation date, 10 per page, filter by status.',
      security: BUYER_SECURITY,
      querystring: {
        type: 'object',
        additionalProperties: false,
        properties: {
          page: { type: 'integer', minimum: 1, default: 1 },
          limit: { type: 'integer', minimum: 1, maximum: 100, default: 10 },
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
          // BUG-ORD-08: orderBy: { createdAt: 'asc' }.
          orderBy: [{ createdAt: bug('BUG-ORD-08') ? 'asc' : 'desc' }, { number: bug('BUG-ORD-08') ? 'asc' : 'desc' }],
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
          total: fromQ(shownTotal(o)),
          itemsCount: o.items.reduce((s, i) => s + i.quantity, 0),
          createdAt: isoBaku(o.createdAt),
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
      description: 'ORD-10, ORD-14: only your own orders; someone else\'s order → 404.',
      security: BUYER_SECURITY,
      params: idParam,
      querystring: { type: 'object', properties: { ...langQuery } },
      response: { 200: { $ref: 'Order#' }, ...errors(401, 404) },
    },
    handler: async (request) => {
      const { tenant } = request.lab!;
      // BUG-API-04: findUnique({ where: { id } }) without the owner — any order of the tenant is returned (IDOR).
      const where = bug('BUG-API-04') ? idWhere(tenant.id, request.params.id) : ownWhere(request);
      const order = await app.prisma.order.findFirst({ where, include: orderInclude });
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
        'ORD-4, API-30: the buyer cancels in statuses created and paid. A paid order is refunded in full, delivery included (ORD-5), ' +
        'the goods return to stock and the promo usage is given back (PROMO-7). Otherwise 409 MSG-34.',
      security: BUYER_SECURITY,
      params: idParam,
      querystring: { type: 'object', properties: { ...langQuery } },
      body: { type: 'object', nullable: true, additionalProperties: false, properties: { reason: { type: 'string', maxLength: 200 } } },
      response: { 200: { $ref: 'Order#' }, ...errors(401, 404, 409) },
    },
    handler: async (request) => {
      const lang = langOf(request.query, request.headers['accept-language']);
      const order = await findOrder(app.prisma, ownWhere(request));
      const cancellable: OrderStatus[] = ['created', 'paid'];
      // BUG-ORD-01: the buyer can also cancel orders that are being assembled or already on the way.
      if (bug('BUG-ORD-01')) cancellable.push('assembling', 'delivering');
      if (!cancellable.includes(order.status)) throw msgError(409, 'ORDER_NOT_CANCELLABLE', 'MSG-34');
      const updated = await cancelOrder(app.prisma, order, 'buyer', request.lab!.buyerId, request.body?.reason?.trim() || null);
      return orderDto(updated, lang);
    },
  });

  app.post<{ Params: { id: string }; Querystring: { lang?: string } }>('/:id/advance', {
    config: { auth: true },
    schema: {
      tags: ['Orders'],
      summary: 'Simulation: move the order to the next fulfilment status',
      description:
        'Training helper that plays the warehouse and the courier: paid → assembling → delivering → delivered. ' +
        'Other statuses → 409 ORDER_FINAL. The seller-admin API is PATCH /admin/orders/{id}/status.',
      security: BUYER_SECURITY,
      params: idParam,
      querystring: { type: 'object', properties: { ...langQuery } },
      response: { 200: { $ref: 'Order#' }, ...errors(401, 404, 409) },
    },
    handler: async (request) => {
      const { tenant, now } = request.lab!;
      const order = await findOrder(app.prisma, ownWhere(request));
      const next = NEXT_STATUS[order.status];
      if (!next) throw conflict('ORDER_FINAL', `Order in status "${order.status}" has no next status`);
      const updated = await app.prisma.$transaction(async (tx) => {
        const moved = await tx.order.updateMany({
          where: { id: order.id, tenantId: tenant.id, status: order.status },
          data: { status: next, ...(next === 'delivered' ? { deliveredAt: now } : {}) },
        });
        if (!moved.count) throw conflict('ORDER_CHANGED', 'Order status changed meanwhile, reload it');
        await tx.orderStatusHistory.create({
          data: { tenantId: tenant.id, orderId: order.id, fromStatus: order.status, toStatus: next, reason: 'simulation', actorRole: 'system' },
        });
        return tx.order.findUniqueOrThrow({ where: { id: order.id }, include: orderInclude });
      });
      return orderDto(updated, langOf(request.query, request.headers['accept-language']));
    },
  });
}
