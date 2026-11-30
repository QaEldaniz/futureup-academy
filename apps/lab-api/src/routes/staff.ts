import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { OrderStatus, Prisma } from '../db.js';
import { orderDto, orderInclude, shownTotal } from '../lib/dto.js';
import { badRequest, conflict } from '../lib/errors.js';
import { langOf } from '../lib/i18n.js';
import { fromQ, qToDecimalString, toQ } from '../lib/money.js';
import { isoBaku } from '../lib/time.js';
import { cancelOrder, findOrder, sellerSetStatus, supportRefund } from '../services/orders.js';
import { BUYER_SECURITY, errors, langQuery } from '../schemas.js';

const STATUSES = ['created', 'paid', 'assembling', 'delivering', 'delivered', 'cancelled', 'refunded'] as const;
const idParam = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', minLength: 1, maxLength: 64, description: 'Order id (uuid) or number (FM-20261201-0001)' } },
} as const;

function byId(tenantId: string, id: string): Prisma.OrderWhereInput {
  return /^FM-\d{8}-\d{4}$/i.test(id) ? { tenantId, number: id.toUpperCase() } : { tenantId, id };
}

/** Staff order list: every order of the tenant (SRS §4: the stand's seller-admin sees all sellers' orders). */
async function listOrders(app: FastifyInstance, request: FastifyRequest<{ Querystring: { status?: OrderStatus; buyer?: string; page: number; limit: number } }>) {
  const { tenant } = request.lab!;
  const { status, buyer, page, limit } = request.query;
  const where: Prisma.OrderWhereInput = { tenantId: tenant.id, ...(status ? { status } : {}) };
  if (buyer) {
    where.user = { OR: [{ email: { contains: buyer, mode: 'insensitive' } }, { name: { contains: buyer, mode: 'insensitive' } }, { phone: { contains: buyer } }] };
  }
  const [total, rows] = await Promise.all([
    app.prisma.order.count({ where }),
    app.prisma.order.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { number: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
      include: { user: { select: { name: true, email: true } }, items: { select: { quantity: true } } },
    }),
  ]);
  return {
    items: rows.map((o) => ({
      id: o.id,
      number: o.number,
      status: o.status,
      total: fromQ(shownTotal(o)),
      itemsCount: o.items.reduce((s, i) => s + i.quantity, 0),
      buyer: { name: o.user.name, email: o.user.email },
      deliveredAt: isoBaku(o.deliveredAt),
      createdAt: isoBaku(o.createdAt),
    })),
    page,
    limit,
    total,
    totalPages: Math.ceil(total / limit),
  };
}

const listQuery = {
  type: 'object',
  additionalProperties: false,
  properties: {
    status: { type: 'string', enum: [...STATUSES] },
    buyer: { type: 'string', maxLength: 100, description: 'Buyer email, name or phone (substring)' },
    page: { type: 'integer', minimum: 1, default: 1 },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
    ...langQuery,
  },
} as const;

export async function adminRoutes(app: FastifyInstance) {
  const cfg = { auth: true, role: 'seller_admin' as const };

  app.get<{ Querystring: { status?: OrderStatus; buyer?: string; page: number; limit: number } }>('/orders', {
    config: cfg,
    schema: { tags: ['Seller admin'], summary: 'All orders of the shop', security: BUYER_SECURITY, querystring: listQuery, response: { ...errors(401, 403) } },
    handler: (request) => listOrders(app, request),
  });

  app.get<{ Params: { id: string }; Querystring: { lang?: string } }>('/orders/:id', {
    config: cfg,
    schema: { tags: ['Seller admin'], summary: 'Order card', security: BUYER_SECURITY, params: idParam, response: { 200: { $ref: 'Order#' }, ...errors(401, 403, 404) } },
    handler: async (request) => orderDto(await findOrder(app.prisma, byId(request.lab!.tenant.id, request.params.id)), langOf(request.query, request.headers['accept-language'])),
  });

  app.patch<{ Params: { id: string }; Body: { status: OrderStatus }; Querystring: { lang?: string } }>('/orders/:id/status', {
    config: cfg,
    schema: {
      tags: ['Seller admin'],
      summary: 'Change the order status (API-31)',
      description:
        'ORD-3, table 10.3: paid → assembling | cancelled; assembling → delivering | cancelled; delivering → delivered. ' +
        'Any other transition → 409; `cancelled` and `refunded` are final. A buyer token → 403. Cancelling refunds the payment (ORD-5).',
      security: BUYER_SECURITY,
      params: idParam,
      querystring: { type: 'object', properties: { ...langQuery } },
      body: { type: 'object', additionalProperties: false, required: ['status'], properties: { status: { type: 'string', enum: [...STATUSES] } } },
      response: { 200: { $ref: 'Order#' }, ...errors(400, 401, 403, 404, 409) },
    },
    handler: async (request) => {
      const { tenant, buyerId, now } = request.lab!;
      const order = await findOrder(app.prisma, byId(tenant.id, request.params.id));
      const updated = await sellerSetStatus(app.prisma, order, request.body.status, buyerId!, now);
      return orderDto(updated, langOf(request.query, request.headers['accept-language']));
    },
  });

  app.patch<{ Params: { id: string }; Body: { price?: number | string; oldPrice?: number | string | null; stock?: number } }>('/products/:id', {
    config: cfg,
    schema: {
      tags: ['Seller admin'],
      summary: 'Set price, seller discount (old price) or stock of a product',
      description:
        'Seller discount = `oldPrice` (crossed out) above the new `price` (CAT-4); `oldPrice: null` removes it. Buyers see the change in the cart (CART-8, MSG-35).',
      security: BUYER_SECURITY,
      params: { type: 'object', required: ['id'], properties: { id: { type: 'string', minLength: 1, maxLength: 64, description: 'Product id or SKU' } } },
      body: {
        type: 'object',
        additionalProperties: false,
        minProperties: 1,
        properties: {
          price: { type: ['number', 'string'], description: 'New price, AZN' },
          oldPrice: { type: ['number', 'string'], nullable: true, description: 'Price before the seller discount, AZN' },
          stock: { type: 'integer', minimum: 0, maximum: 100000 },
        },
      },
      response: { ...errors(400, 401, 403, 404) },
    },
    handler: async (request) => {
      const { tenant } = request.lab!;
      const id = request.params.id;
      const product = await app.prisma.product.findFirst({ where: /^FM-\d+$/i.test(id) ? { tenantId: tenant.id, sku: id.toUpperCase() } : { tenantId: tenant.id, id } });
      if (!product) throw badRequest('NOT_FOUND', 'Product not found', 'id');
      const b = request.body;
      const data: Prisma.ProductUpdateInput = {};
      if (b.price !== undefined) {
        if (toQ(String(b.price)) <= 0) throw badRequest('VALIDATION_ERROR', 'price must be positive', 'price');
        data.price = qToDecimalString(toQ(String(b.price)));
      }
      if (b.oldPrice !== undefined) data.oldPrice = b.oldPrice === null ? null : qToDecimalString(toQ(String(b.oldPrice)));
      const newPrice = toQ(String(data.price ?? product.price));
      const newOld = data.oldPrice === undefined ? product.oldPrice : data.oldPrice;
      if (newOld !== null && newOld !== undefined && toQ(String(newOld)) <= newPrice) throw badRequest('VALIDATION_ERROR', 'oldPrice must be greater than price', 'oldPrice');
      // Real time on purpose: compared with the moment a promo code was applied to a cart (CART-8 / PROMO-10).
      if (b.price !== undefined || b.oldPrice !== undefined) data.priceChangedAt = new Date();
      const updated = await app.prisma.product.update({ where: { id: product.id }, data });
      if (b.stock !== undefined) await app.prisma.stock.updateMany({ where: { tenantId: tenant.id, productId: product.id }, data: { quantity: b.stock } });
      const stock = await app.prisma.stock.findFirst({ where: { tenantId: tenant.id, productId: product.id } });
      return {
        id: updated.id,
        sku: updated.sku,
        price: fromQ(toQ(updated.price)),
        oldPrice: updated.oldPrice === null ? null : fromQ(toQ(updated.oldPrice)),
        stock: stock?.quantity ?? 0,
        reserved: stock?.reserved ?? 0,
      };
    },
  });
}

export async function supportRoutes(app: FastifyInstance) {
  const cfg = { auth: true, role: 'support' as const };

  app.get<{ Querystring: { status?: OrderStatus; buyer?: string; page: number; limit: number } }>('/orders', {
    config: cfg,
    schema: { tags: ['Support'], summary: 'Find orders (any buyer)', security: BUYER_SECURITY, querystring: listQuery, response: { ...errors(401, 403) } },
    handler: (request) => listOrders(app, request),
  });

  app.get<{ Params: { id: string }; Querystring: { lang?: string } }>('/orders/:id', {
    config: cfg,
    schema: { tags: ['Support'], summary: 'Order card', security: BUYER_SECURITY, params: idParam, response: { 200: { $ref: 'Order#' }, ...errors(401, 403, 404) } },
    handler: async (request) => orderDto(await findOrder(app.prisma, byId(request.lab!.tenant.id, request.params.id)), langOf(request.query, request.headers['accept-language'])),
  });

  app.post<{ Params: { id: string }; Querystring: { lang?: string } }>('/orders/:id/cancel', {
    config: cfg,
    schema: {
      tags: ['Support'],
      summary: 'Cancel an order in assembling (API-32)',
      description: 'Table 10.3: support cancels orders in `assembling`, the payment is refunded in full (ORD-5). Other statuses → 409.',
      security: BUYER_SECURITY,
      params: idParam,
      querystring: { type: 'object', properties: { ...langQuery } },
      response: { 200: { $ref: 'Order#' }, ...errors(401, 403, 404, 409) },
    },
    handler: async (request) => {
      const { tenant, buyerId } = request.lab!;
      const order = await findOrder(app.prisma, byId(tenant.id, request.params.id));
      if (order.status !== 'assembling') throw conflict('INVALID_TRANSITION', `Support cancels only assembling orders (now ${order.status})`, 'status');
      return orderDto(await cancelOrder(app.prisma, order, 'support', buyerId, 'cancelled by support'), langOf(request.query, request.headers['accept-language']));
    },
  });

  app.post<{ Params: { id: string }; Querystring: { lang?: string } }>('/orders/:id/refund', {
    config: cfg,
    schema: {
      tags: ['Support'],
      summary: 'Refund a delivered order (API-32)',
      description: 'ORD-6: delivered → refunded, not later than 14 days after delivery (else 409 MSG-41). The items after discount are returned, delivery is not.',
      security: BUYER_SECURITY,
      params: idParam,
      querystring: { type: 'object', properties: { ...langQuery } },
      response: { 200: { $ref: 'Order#' }, ...errors(401, 403, 404, 409) },
    },
    handler: async (request) => {
      const { tenant, buyerId, now } = request.lab!;
      const order = await findOrder(app.prisma, byId(tenant.id, request.params.id));
      return orderDto(await supportRefund(app.prisma, order, buyerId!, now), langOf(request.query, request.headers['accept-language']));
    },
  });
}
