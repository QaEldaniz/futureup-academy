import type { FastifyInstance } from 'fastify';
import { badRequest } from '../lib/errors.js';
import { langOf, pick } from '../lib/i18n.js';
import { fromQ } from '../lib/money.js';
import { RULES } from '../seed/data.js';
import { cartTotals, getCart } from '../services/cart.js';
import { deliverySlots, quoteDelivery } from '../services/delivery.js';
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
      return rows.map((d) => ({ id: d.id, code: d.code, name: pick(d, 'name', lang), zone: d.zone, distanceKm: Number(d.distanceKm) }));
    },
  });

  app.get<{ Querystring: { district?: string; date?: string } }>('/slots', {
    schema: {
      tags: ['Delivery'],
      summary: 'Delivery slots (Asia/Baku): today + 6 days',
      description:
        `DLV-11: windows ${RULES.slotWindows.join(', ')}; a slot can be chosen ≥ ${RULES.slotLeadMinutes / 60} h before it starts; ` +
        `at most ${RULES.slotCapacity} orders per zone and slot (\`full: true\` — «Нет мест»). Pass \`district\` (code or id) to see the zone load. ` +
        'Honours X-Test-Now on stage.',
      security: TENANT_SECURITY,
      querystring: {
        type: 'object',
        additionalProperties: false,
        properties: {
          district: { type: 'string', minLength: 1, description: 'District code (nasimi) or id' },
          date: { type: 'string', format: 'date', description: 'Only this Baku date' },
        },
      },
      response: { 200: { type: 'array', items: { $ref: 'DeliverySlot#' } }, ...errors(400, 401) },
    },
    handler: async (request) => {
      const { tenant, now } = request.lab!;
      let zone: string | null = null;
      if (request.query.district) {
        const d = await app.prisma.district.findFirst({
          where: { tenantId: tenant.id, OR: [{ code: request.query.district }, { id: request.query.district }] },
        });
        if (!d) throw badRequest('DISTRICT_NOT_FOUND', 'Unknown district', 'district');
        zone = d.zone;
      }
      return deliverySlots(app.prisma, { tenantId: tenant.id, zone, now, date: request.query.date });
    },
  });

  app.post<{ Body: { districtId: string } }>('/quote', {
    config: { auth: true },
    schema: {
      tags: ['Delivery'],
      summary: 'Courier delivery price for my cart',
      description:
        `DLV-7/8: base tariff of the zone (A 3.00, B 4.00, C 6.00) + weight surcharge (≤ 5 kg 0.00, ≤ 15 kg 2.00, ≤ 30 kg 5.00). ` +
        `In zones A and B the base tariff is 0.00 when items after the promo discount ≥ ${RULES.freeDeliveryFrom} AZN; ` +
        `the surcharge is always charged. Heavier than ${RULES.maxWeightKg} kg → deliverable: false.`,
      security: BUYER_SECURITY,
      body: { type: 'object', additionalProperties: false, required: ['districtId'], properties: { districtId: { type: 'string', minLength: 1 } } },
      response: { 200: { $ref: 'DeliveryQuote#' }, ...errors(400, 401, 422) },
    },
    handler: async (request) => {
      const { tenant, buyerId, now } = request.lab!;
      const cart = await getCart(app.prisma, tenant.id, buyerId!);
      const totals = await cartTotals(app.prisma, cart, tenant.id, buyerId!, now);
      const q = await quoteDelivery(app.prisma, {
        tenantId: tenant.id,
        districtId: request.body.districtId,
        weightKg: totals.weightKg,
        subtotal: totals.subtotal,
        discount: totals.discount,
      });
      return {
        districtId: q.districtId,
        zone: q.zone,
        weightKg: totals.weightKg,
        baseFee: fromQ(q.baseFee),
        weightFee: fromQ(q.weightFee),
        fee: fromQ(q.fee),
        isFree: q.fee === 0 && q.deliverable,
        freeFrom: fromQ(RULES.freeDeliveryFrom * 100),
        deliverable: q.deliverable,
        slots: await deliverySlots(app.prisma, { tenantId: tenant.id, zone: q.zone, now }),
      };
    },
  });
}
