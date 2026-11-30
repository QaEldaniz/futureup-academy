import type { FastifyInstance } from 'fastify';

/**
 * Shared JSON schemas. They validate requests, serialize responses AND become the OpenAPI
 * components at /api/lab/docs — a teaching artefact, so every field is described.
 *
 * Reference them as { $ref: 'Product#' }.
 */

const money = (description: string) => ({
  type: 'string',
  pattern: '^-?\\d+\\.\\d{2}$',
  description: `${description}, AZN as a string with 2 decimals (SRS API-6)`,
  examples: ['24.90'],
});
const nullable = (schema: Record<string, unknown>) => ({ ...schema, nullable: true });

export const sharedSchemas = [
  {
    $id: 'Error',
    type: 'object',
    description: 'Every error response of the stand',
    required: ['error', 'requestId'],
    properties: {
      error: {
        type: 'object',
        required: ['code', 'message'],
        properties: {
          code: { type: 'string', description: 'Machine-readable code', examples: ['PROMO_EXPIRED'] },
          message: { type: 'string', description: 'Human-readable message (en)' },
          field: { type: 'string', description: 'Request field the error is about, if any', examples: ['code'] },
          fields: { type: 'object', additionalProperties: { type: 'string' }, description: 'SRS API-4: { field: message }' },
          requestId: { type: 'string', description: 'Same as the top-level requestId' },
        },
      },
      requestId: { type: 'string', description: 'Same as the X-Request-Id header; look it up in GET /api/lab/logs', examples: ['req_3f9a1c2b7d4e5f60'] },
    },
  },
  {
    $id: 'Tenant',
    type: 'object',
    required: ['id', 'name', 'kind', 'release', 'environment', 'effectiveEnvironment', 'createdAt'],
    properties: {
      id: { type: 'string', format: 'uuid' },
      name: { type: 'string', examples: ['Aysel — QA-11'] },
      kind: { type: 'string', enum: ['dev', 'lms'], description: 'dev = created via POST /tenants/dev; lms = provisioned by FutureUp LMS' },
      release: { type: 'string', enum: ['1.0', '1.1', '1.2'], description: 'Product release this sandbox runs' },
      environment: { type: 'string', enum: ['stage', 'prod'], description: 'Tenant setting' },
      effectiveEnvironment: { type: 'string', enum: ['stage', 'prod'], description: 'Environment of this request (the host may override the setting)' },
      createdAt: { type: 'string', format: 'date-time' },
      resetAt: nullable({ type: 'string', format: 'date-time' }),
      features: { type: 'object', additionalProperties: { type: 'boolean' }, description: 'Storefront switches of this release (opaque)' },
    },
  },
  {
    $id: 'TenantCreated',
    type: 'object',
    required: ['tenant', 'tenantToken'],
    properties: {
      tenant: { $ref: 'Tenant#' },
      tenantToken: { type: 'string', description: 'Send it as the X-Lab-Tenant header' },
    },
  },
  {
    $id: 'User',
    type: 'object',
    required: ['id', 'email', 'name', 'createdAt'],
    properties: {
      id: { type: 'string', format: 'uuid' },
      email: { type: 'string' },
      name: { type: 'string' },
      firstName: { type: 'string' },
      lastName: { type: 'string' },
      role: { type: 'string', enum: ['buyer', 'seller_admin', 'support'] },
      phone: nullable({ type: 'string', examples: ['+994501234567'] }),
      birthDate: nullable({ type: 'string', format: 'date' }),
      createdAt: { type: 'string', format: 'date-time' },
    },
  },
  {
    $id: 'AuthResult',
    type: 'object',
    required: ['token', 'user'],
    properties: {
      token: { type: 'string', description: 'Buyer JWT (7 days). Send as Authorization: Bearer <token>' },
      user: { $ref: 'User#' },
    },
  },
  {
    $id: 'Category',
    type: 'object',
    required: ['id', 'slug', 'name'],
    properties: {
      id: { type: 'string', format: 'uuid' },
      slug: { type: 'string', examples: ['electronics'] },
      name: { type: 'string', description: 'Name in the requested language' },
      icon: nullable({ type: 'string' }),
      productsCount: { type: 'integer' },
    },
  },
  {
    $id: 'District',
    type: 'object',
    required: ['id', 'code', 'name', 'zone'],
    properties: {
      id: { type: 'string', format: 'uuid' },
      code: { type: 'string', examples: ['nasimi'] },
      name: { type: 'string', examples: ['Nəsimi'] },
      zone: { type: 'string', enum: ['A', 'B', 'C'], description: 'Delivery zone (SRS §9.2)' },
      distanceKm: { type: 'number' },
    },
  },
  {
    $id: 'ProductSummary',
    type: 'object',
    required: ['id', 'sku', 'name', 'price', 'currency', 'rating', 'inStock'],
    properties: {
      id: { type: 'string', format: 'uuid' },
      sku: { type: 'string', examples: ['FM-1042'] },
      name: { type: 'string' },
      price: money('Current price'),
      oldPrice: nullable(money('Price before discount')),
      discountPercent: nullable({ type: 'integer', description: 'CAT-4 badge −N%' }),
      currency: { type: 'string', enum: ['AZN'] },
      rating: { type: 'number', minimum: 0, maximum: 5 },
      reviewsCount: { type: 'integer' },
      weightKg: { type: 'number' },
      inStock: { type: 'boolean' },
      stock: { type: 'integer', description: 'Units available' },
      imageUrl: nullable({ type: 'string' }),
      category: {
        type: 'object',
        properties: { id: { type: 'string' }, slug: { type: 'string' }, name: { type: 'string' }, icon: nullable({ type: 'string' }) },
      },
      seller: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, district: { type: 'string', description: 'Seller district name' } } },
    },
  },
  {
    $id: 'ProductDetail',
    type: 'object',
    required: ['id', 'sku', 'name', 'price', 'currency', 'description'],
    properties: {
      id: { type: 'string', format: 'uuid' },
      sku: { type: 'string' },
      name: { type: 'string' },
      names: { type: 'object', properties: { az: { type: 'string' }, ru: { type: 'string' }, en: { type: 'string' } } },
      description: { type: 'string' },
      price: money('Current price'),
      oldPrice: nullable(money('Price before discount')),
      discountPercent: nullable({ type: 'integer', description: 'CAT-4 badge −N%' }),
      currency: { type: 'string', enum: ['AZN'] },
      rating: { type: 'number' },
      reviewsCount: { type: 'integer' },
      weightKg: { type: 'number' },
      inStock: { type: 'boolean' },
      stock: { type: 'integer' },
      imageUrl: nullable({ type: 'string' }),
      category: {
        type: 'object',
        properties: { id: { type: 'string' }, slug: { type: 'string' }, name: { type: 'string' }, icon: nullable({ type: 'string' }) },
      },
      seller: {
        type: 'object',
        properties: { id: { type: 'string' }, name: { type: 'string' }, rating: { type: 'number' }, phone: { type: 'string' }, district: { type: 'string' } },
      },
    },
  },
  {
    $id: 'ProductPage',
    type: 'object',
    required: ['items', 'page', 'limit', 'total', 'totalPages'],
    properties: {
      items: { type: 'array', items: { $ref: 'ProductSummary#' } },
      page: { type: 'integer' },
      limit: { type: 'integer' },
      total: { type: 'integer' },
      totalPages: { type: 'integer' },
      popular: { type: 'array', items: { $ref: 'ProductSummary#' }, description: 'CAT-12: 8 popular products when nothing is found' },
      message: { type: 'string', description: 'MSG-18 when nothing is found' },
    },
  },
  {
    $id: 'CartItem',
    type: 'object',
    required: ['productId', 'sku', 'name', 'unitPrice', 'quantity', 'lineTotal'],
    properties: {
      productId: { type: 'string', format: 'uuid' },
      sku: { type: 'string' },
      name: { type: 'string' },
      unitPrice: money('Price per unit'),
      quantity: { type: 'integer' },
      lineTotal: money('unitPrice × quantity'),
      weightKg: { type: 'number', description: 'Weight of the line' },
      available: { type: 'integer', description: 'Units available now' },
      outOfStock: { type: 'boolean', description: 'CART-11: not counted, not ordered' },
    },
  },
  {
    $id: 'Cart',
    type: 'object',
    required: ['items', 'subtotal', 'discount', 'total', 'itemsCount', 'weightKg'],
    properties: {
      items: { type: 'array', items: { $ref: 'CartItem#' } },
      promo: nullable({
        type: 'object',
        properties: {
          code: { type: 'string' },
          type: { type: 'string', enum: ['percent', 'fixed'] },
          value: { type: 'number' },
          description: { type: 'string' },
          discount: money('Discount of this code'),
        },
      }),
      promos: {
        type: 'array',
        description: 'Applied promo codes (PROMO-1: at most one)',
        items: {
          type: 'object',
          properties: { code: { type: 'string' }, type: { type: 'string' }, value: { type: 'number' }, description: { type: 'string' }, discount: money('Discount') },
        },
      },
      subtotal: money('Sum of lines'),
      discount: money('Promo discount'),
      total: money('subtotal − discount (delivery is added at checkout)'),
      delivery: nullable({ type: 'string', description: 'null — «рассчитывается при оформлении» (CART-6)' }),
      itemsCount: { type: 'integer', description: 'Total units' },
      weightKg: { type: 'number' },
      minOrder: money('Minimum order after discount'),
      freeDeliveryFrom: money('Free delivery threshold (after discount)'),
      canCheckout: { type: 'boolean', description: 'CART-7: «Оформить заказ» is enabled' },
      minOrderMessage: nullable({ type: 'string', description: 'MSG-21 when the minimum is not reached' }),
      notice: nullable({ type: 'string', description: 'Info message of the last action (MSG-37)' }),
      warnings: {
        type: 'array',
        items: {
          type: 'object',
          properties: { code: { type: 'string' }, message: { type: 'string' }, productId: { type: 'string' } },
        },
        description: 'Non-blocking problems: promo no longer applicable, stock dropped …',
      },
    },
  },
  {
    $id: 'DeliverySlot',
    type: 'object',
    required: ['date', 'window', 'available'],
    properties: {
      date: { type: 'string', format: 'date', description: 'Asia/Baku date' },
      window: { type: 'string', examples: ['13:00-16:00'] },
      available: { type: 'boolean', description: 'Can be chosen now (≥ 2 h before start and not full)' },
      full: { type: 'boolean', description: '20 orders of the zone already in this slot («Нет мест»)' },
    },
  },
  {
    $id: 'DeliveryQuote',
    type: 'object',
    required: ['districtId', 'zone', 'weightKg', 'fee', 'isFree', 'deliverable'],
    properties: {
      districtId: { type: 'string', format: 'uuid' },
      zone: { type: 'string', enum: ['A', 'B', 'C'] },
      weightKg: { type: 'number' },
      baseFee: money('Base tariff of the zone (0.00 when free)'),
      weightFee: money('Weight surcharge'),
      fee: money('Delivery fee = baseFee + weightFee'),
      isFree: { type: 'boolean' },
      freeFrom: money('Free delivery threshold'),
      deliverable: { type: 'boolean', description: 'false when the order is heavier than 30 kg' },
      total: money('Items after discount + delivery'),
      slots: { type: 'array', items: { $ref: 'DeliverySlot#' } },
    },
  },
  {
    $id: 'OrderItem',
    type: 'object',
    required: ['productId', 'sku', 'name', 'unitPrice', 'quantity', 'lineTotal'],
    properties: {
      productId: { type: 'string', format: 'uuid' },
      sku: { type: 'string' },
      name: { type: 'string', description: 'Name at the moment of purchase' },
      unitPrice: money('Price at the moment of purchase'),
      quantity: { type: 'integer' },
      lineTotal: money('unitPrice × quantity'),
    },
  },
  {
    $id: 'Order',
    type: 'object',
    required: ['id', 'number', 'status', 'items', 'subtotal', 'discount', 'deliveryFee', 'total', 'createdAt'],
    properties: {
      id: { type: 'string', format: 'uuid' },
      number: { type: 'string', description: 'ORD-1: FM-YYYYMMDD-NNNN', examples: ['FM-20261201-0001'] },
      status: { type: 'string', enum: ['created', 'paid', 'assembling', 'delivering', 'delivered', 'cancelled', 'refunded'] },
      deliveryMethod: { type: 'string', enum: ['courier', 'pickup'] },
      items: { type: 'array', items: { $ref: 'OrderItem#' } },
      subtotal: money('Sum of lines'),
      discount: money('Promo discount'),
      deliveryFee: money('Delivery fee'),
      total: money('subtotal − discount + deliveryFee'),
      weightKg: { type: 'number' },
      promoCode: nullable({ type: 'string' }),
      district: nullable({ type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, zone: { type: 'string' } } }),
      street: nullable({ type: 'string' }),
      apartment: nullable({ type: 'string' }),
      comment: nullable({ type: 'string' }),
      slot: nullable({ type: 'object', properties: { date: { type: 'string' }, window: { type: 'string' } } }),
      recipient: nullable({ type: 'object', properties: { name: nullable({ type: 'string' }), phone: nullable({ type: 'string' }) } }),
      payment: nullable({
        type: 'object',
        properties: {
          method: { type: 'string', enum: ['card'] },
          status: { type: 'string', enum: ['pending', 'succeeded', 'declined', 'refunded'] },
          amount: money('Amount'),
          cardLast4: nullable({ type: 'string' }),
          at: { type: 'string', format: 'date-time' },
        },
      }),
      refunds: { type: 'array', items: { type: 'object', properties: { amount: money('Refunded'), reason: nullable({ type: 'string' }), at: { type: 'string' } } } },
      history: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            from: nullable({ type: 'string' }),
            to: { type: 'string' },
            reason: nullable({ type: 'string' }),
            actor: nullable({ type: 'string', description: 'buyer | seller_admin | support | gateway | system' }),
            at: { type: 'string', format: 'date-time' },
          },
        },
      },
      canCancel: { type: 'boolean', description: 'ORD-4: the buyer sees «Отменить заказ»' },
      canPay: { type: 'boolean', description: 'status created: «Оплатить»' },
      payUntil: nullable({ type: 'string', format: 'date-time', description: 'ORD-8: an unpaid order is cancelled after this moment' }),
      deliveredAt: nullable({ type: 'string', format: 'date-time' }),
      createdAt: { type: 'string', format: 'date-time' },
      updatedAt: { type: 'string', format: 'date-time' },
    },
  },
  {
    $id: 'OrderSummary',
    type: 'object',
    required: ['id', 'number', 'status', 'total', 'itemsCount', 'createdAt'],
    properties: {
      id: { type: 'string', format: 'uuid' },
      number: { type: 'string' },
      status: { type: 'string' },
      total: money('Order total'),
      itemsCount: { type: 'integer' },
      createdAt: { type: 'string', format: 'date-time' },
    },
  },
  {
    $id: 'OrderPage',
    type: 'object',
    required: ['items', 'page', 'limit', 'total', 'totalPages'],
    properties: {
      items: { type: 'array', items: { $ref: 'OrderSummary#' } },
      page: { type: 'integer' },
      limit: { type: 'integer' },
      total: { type: 'integer' },
      totalPages: { type: 'integer' },
    },
  },
  {
    $id: 'LogEntry',
    type: 'object',
    required: ['requestId', 'method', 'path', 'status', 'ms', 'createdAt'],
    properties: {
      requestId: { type: 'string' },
      method: { type: 'string' },
      path: { type: 'string' },
      status: { type: 'integer' },
      ms: { type: 'integer', description: 'Server time, milliseconds' },
      level: { type: 'string', enum: ['INFO', 'WARN', 'ERROR'] },
      message: nullable({ type: 'string', description: 'Application message' }),
      errorCode: nullable({ type: 'string' }),
      body: nullable({ type: 'string', description: 'Request body, secrets replaced with ***' }),
      userId: nullable({ type: 'string' }),
      createdAt: { type: 'string', format: 'date-time' },
    },
  },
] as const;

export function registerSchemas(app: FastifyInstance) {
  for (const s of sharedSchemas) app.addSchema(s as unknown as Record<string, unknown>);
}

/** Standard error responses for route schemas. */
export function errors(...codes: number[]) {
  const out: Record<number, unknown> = {};
  for (const c of codes) out[c] = { $ref: 'Error#' };
  return out;
}

export const langQuery = {
  lang: { type: 'string', enum: ['az', 'ru', 'en'], description: 'Language of names, descriptions and messages (default: Accept-Language, else az)' },
} as const;

type Security = Array<{ [scheme: string]: string[] }>;
export const TENANT_SECURITY: Security = [{ tenantToken: [] }, { bearerAuth: [] }];
export const BUYER_SECURITY: Security = [{ bearerAuth: [] }];
