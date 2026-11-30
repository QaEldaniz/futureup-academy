import { bug } from '@futureup/lab-bugs';
import type { Prisma, PrismaClient } from '../db.js';
import { unprocessable } from '../lib/errors.js';
import { toQ, type Qepik } from '../lib/money.js';
import { addDays, bakuDate, bakuInstant } from '../lib/time.js';
import { RULES, WEIGHT_SURCHARGE, type Zone } from '../seed/data.js';

type Db = PrismaClient | Prisma.TransactionClient;

export interface Slot {
  date: string;
  window: string;
  available: boolean;
  /** true when the zone already has 20 orders in this slot («Нет мест»). */
  full: boolean;
}

/**
 * DLV-11: 2-hour slots for today + 6 days (Asia/Baku). A slot can be chosen ≥ 2 h before it starts;
 * with a zone, slots that already hold 20 orders (+ seeded load) are full.
 */
export async function deliverySlots(db: Db, args: { tenantId: string; zone?: string | null; now: Date; date?: string }): Promise<Slot[]> {
  const dates: string[] = [];
  for (let d = 0; d <= RULES.slotDays; d++) dates.push(bakuDate(addDays(args.now, d)));
  const wanted = args.date ? dates.filter((d) => d === args.date) : dates;

  const load = new Map<string, number>();
  if (args.zone) {
    const [reserved, orders] = await Promise.all([
      db.slotLoad.findMany({ where: { tenantId: args.tenantId, zone: args.zone, date: { in: wanted } } }),
      db.order.groupBy({
        by: ['slotDate', 'slotWindow'],
        where: { tenantId: args.tenantId, zone: args.zone, slotDate: { in: wanted }, status: { not: 'cancelled' } },
        _count: { _all: true },
      }),
    ]);
    for (const r of reserved) load.set(`${r.date}|${r.window}`, (load.get(`${r.date}|${r.window}`) ?? 0) + r.reserved);
    for (const o of orders) load.set(`${o.slotDate}|${o.slotWindow}`, (load.get(`${o.slotDate}|${o.slotWindow}`) ?? 0) + o._count._all);
  }

  const slots: Slot[] = [];
  for (const date of wanted) {
    for (const window of RULES.slotWindows) {
      const start = bakuInstant(date, window.split('-')[0]);
      const leadOk = start.getTime() - args.now.getTime() >= RULES.slotLeadMinutes * 60_000;
      const full = (load.get(`${date}|${window}`) ?? 0) >= RULES.slotCapacity;
      slots.push({ date, window, available: leadOk && !full, full });
    }
  }
  return slots;
}

export async function assertSlot(db: Db, args: { tenantId: string; zone: string; now: Date; slot: { date: string; window: string } }) {
  const slots = await deliverySlots(db, { tenantId: args.tenantId, zone: args.zone, now: args.now, date: args.slot.date });
  const found = slots.find((s) => s.window === args.slot.window);
  if (!found) throw unprocessable('SLOT_UNAVAILABLE', 'Delivery slot does not exist', 'slot');
  if (found.full) throw unprocessable('SLOT_FULL', 'No places left in this delivery slot', 'slot');
  if (!found.available) throw unprocessable('SLOT_UNAVAILABLE', 'Delivery slot is too soon or in the past', 'slot');
}

export interface DeliveryQuote {
  zone: string;
  baseFee: Qepik;
  weightFee: Qepik;
  fee: Qepik;
  isFreeBase: boolean;
  deliverable: boolean;
}

/** DLV-7/DLV-8: base tariff of the zone (0 in zones A/B from 30 ₼ after discount) + weight surcharge; > 30 kg not delivered. */
export async function quoteDelivery(
  db: Db,
  args: { tenantId: string; districtId: string; weightKg: number; subtotal: Qepik; discount: Qepik },
): Promise<DeliveryQuote & { districtId: string }> {
  const district = await db.district.findFirst({ where: { id: args.districtId, tenantId: args.tenantId } });
  if (!district) throw unprocessable('DISTRICT_NOT_FOUND', 'Unknown district', 'districtId');
  const zone = district.zone as Zone;
  if (args.weightKg > RULES.maxWeightKg) {
    return { districtId: district.id, zone, baseFee: 0, weightFee: 0, fee: 0, isFreeBase: false, deliverable: false };
  }
  const tariff = await db.deliveryTariff.findFirst({ where: { tenantId: args.tenantId, zone } });
  const base = toQ(tariff?.baseFee ?? 0);
  const weightFee = toQ(WEIGHT_SURCHARGE.find((w) => args.weightKg <= w.upToKg)?.fee ?? 0);

  // BUG-CART-05: the free-delivery threshold is compared with the subtotal BEFORE the promo discount.
  const itemsTotal = bug('BUG-CART-05') ? args.subtotal : args.subtotal - args.discount;
  const isFreeBase = RULES.freeDeliveryZones.includes(zone) && itemsTotal >= RULES.freeDeliveryFrom * 100;
  const baseFee = isFreeBase ? 0 : base;
  return { districtId: district.id, zone, baseFee, weightFee, fee: baseFee + weightFee, isFreeBase, deliverable: true };
}
