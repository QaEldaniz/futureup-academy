import type { FastifyInstance, FastifyRequest } from 'fastify';
import { badRequest } from '../lib/errors.js';
import { langOf, pick } from '../lib/i18n.js';
import { fromQ } from '../lib/money.js';
import { RULES } from '../seed/data.js';
import { evaluateCart, getCart } from '../services/cart.js';
import { deliverySlots, quoteDelivery, zoneOf } from '../services/delivery.js';
import { BUYER_SECURITY, errors, langQuery, TENANT_SECURITY } from '../schemas.js';

export async function deliveryRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { lang?: string } }>('/districts', {
    schema: {
      tags: ['Delivery'],
      summary: 'Baku districts and delivery zones (A / B / C)',
      security: TENANT_SECURITY,
      querystring: { type: 'object', properties: { ...langQuery } },
      response: { 200: { type: 'array', items: { $ref: 'District#' } }, ...errors(401) },
    },
    handler: async (request) => {
      const lang = langOf(request.query, request.headers['accept-language']);
      const rows = await app.prisma.district.findMany({ where: { tenantId: request.lab!.tenant.id }, orderBy: [{ zone: 'asc' }, { nameAz: 'asc' }] });
      return rows.map((d) => ({ id: d.id, code: d.code, name: pick(d, 'name', lang), zone: zoneOf(d), distanceKm: Number(d.distanceKm) }));
    },
  });

  app.get<{ Querystring: { district?: string; date?: string } }>('/slots', {
    schema: {
      tags: ['Delivery'],
      summary: 'Delivery slots (Asia/Baku): today + 6 days',
      description:
        `DLV-11: windows ${RULES.slotWindows.join(', ')}; a slot can be chosen ≥ ${RULES.slotLeadMinutes / 60} h before it starts; ` +
        `at most ${RULES.slotCapacity} orders per zone and slot (\`full: true\` — «Нет мест»). Pass \`district\` (code, name or id) to see the zone load. ` +
        'Honours X-Test-Now on stage.',
      security: TENANT_SECURITY,
      querystring: {
        type: 'object',
        additionalProperties: false,
        properties: {
          district: { type: 'string', minLength: 1, description: 'District code (nasimi), name (Nəsimi) or id' },
          date: { type: 'string', format: 'date', description: 'Only this Baku date' },
        },
      },
      response: { 200: { type: 'array', items: { $ref: 'DeliverySlot#' } }, ...errors(400, 401) },
    },
    handler: async (request) => {
      const { tenant, now } = request.lab!;
      let district = null;
      if (request.query.district) {
        const q = request.query.district;
        const d = await app.prisma.district.findFirst({
          where: { tenantId: tenant.id, OR: [{ code: q }, { id: q }, { nameAz: q }, { nameRu: q }, { nameEn: q }] },
        });
        if (!d) throw badRequest('DISTRICT_NOT_FOUND', 'Unknown district', 'district');
        district = { id: d.id, code: d.code, zone: d.zone };
      }
      return deliverySlots(app.prisma, { tenantId: tenant.id, district, now, date: request.query.date });
    },
  });

  const quote = async (request: FastifyRequest, districtId: string) => {
    const { tenant, buyerId, now } = request.lab!;
    const lang = langOf(request.query, request.headers['accept-language']);
    const cart = await getCart(app.prisma, tenant.id, buyerId!);
    const state = await evaluateCart(app.prisma, cart, { tenantId: tenant.id, userId: buyerId!, now, lang, persist: false });
    const q = await quoteDelivery(app.prisma, { tenantId: tenant.id, districtId, weightKg: state.weightKg, subtotal: state.subtotal, discount: state.discount });
    return {
      districtId: q.districtId,
      zone: q.zone,
      weightKg: state.weightKg,
      baseFee: fromQ(q.baseFee),
      weightFee: fromQ(q.weightFee),
      fee: fromQ(q.fee),
      isFree: q.fee === 0 && q.deliverable,
      freeFrom: fromQ(RULES.freeDeliveryFrom * 100),
      deliverable: q.deliverable,
      total: fromQ(state.itemsTotal + q.fee),
      slots: await deliverySlots(app.prisma, { tenantId: tenant.id, district: q.district, now }),
    };
  };

  const quoteSchema = {
    tags: ['Delivery'],
    summary: 'Courier delivery price for my cart',
    description:
      `DLV-7/8: base tariff of the zone (A 3.00, B 4.00, C 6.00) + weight surcharge (≤ 5 kg 0.00, ≤ 15 kg 2.00, ≤ 30 kg 5.00). ` +
      `In zones A and B the base tariff is 0.00 when items after the promo discount ≥ ${RULES.freeDeliveryFrom} AZN; ` +
      `the surcharge is always charged. Heavier than ${RULES.maxWeightKg} kg → deliverable: false (MSG-29, pickup only).`,
    security: BUYER_SECURITY,
  };

  app.post<{ Body: { districtId: string } }>('/quote', {
    config: { auth: true },
    schema: {
      ...quoteSchema,
      body: { type: 'object', additionalProperties: false, required: ['districtId'], properties: { districtId: { type: 'string', minLength: 1 } } },
      response: { 200: { $ref: 'DeliveryQuote#' }, ...errors(400, 401, 422) },
    },
    handler: async (request) => quote(request, request.body.districtId),
  });

  app.get<{ Querystring: { district: string } }>('/quote', {
    config: { auth: true },
    schema: {
      ...quoteSchema,
      summary: 'Courier delivery price for my cart (API-25)',
      querystring: { type: 'object', required: ['district'], properties: { district: { type: 'string', minLength: 1, description: 'District code or id' } } },
      response: { 200: { $ref: 'DeliveryQuote#' }, ...errors(400, 401, 422) },
    },
    handler: async (request) => quote(request, request.query.district),
  });
}
