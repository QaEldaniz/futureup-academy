import { bug } from '@futureup/lab-bugs';
import type { Prisma, PrismaClient } from '../db.js';
import { msgError, unprocessable } from '../lib/errors.js';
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

export interface DistrictRef {
  id: string;
  code: string;
  zone: string;
}

/** DLV-7 / §9.2: zone of a district. BUG-DLV-01 (1.0): Binəqədi is listed in zone C. */
export function zoneOf(d: Pick<DistrictRef, 'code' | 'zone'>): Zone {
  if (d.code === 'binagadi' && bug('BUG-DLV-01')) return 'C';
  return d.zone as Zone;
}

/**
 * DLV-11: 2-hour slots for today + 6 days (Asia/Baku). A slot can be chosen ≥ 2 h before it starts;
 * at most 20 orders (not cancelled) per ZONE and slot — the pre-booked load of the seed included.
 */
export async function deliverySlots(db: Db, args: { tenantId: string; district?: DistrictRef | null; now: Date; date?: string }): Promise<Slot[]> {
  const dates: string[] = [];
  for (let d = 0; d <= RULES.slotDays; d++) dates.push(bakuDate(addDays(args.now, d)));
  const wanted = args.date ? dates.filter((d) => d === args.date) : dates;

  const load = new Map<string, number>();
  const district = args.district ?? null;
  if (district) {
    // BUG-DLV-06: countOrdersInSlot groups by the address district instead of the delivery zone.
    const byDistrict = bug('BUG-DLV-06');
    const zone = zoneOf(district);
    const [reserved, orders] = await Promise.all([
      db.slotLoad.findMany({
        where: { tenantId: args.tenantId, date: { in: wanted }, ...(byDistrict ? { district: district.code } : { zone }) },
      }),
      db.order.groupBy({
        by: ['slotDate', 'slotWindow'],
        where: {
          tenantId: args.tenantId,
          slotDate: { in: wanted },
          status: { not: 'cancelled' },
          deliveryMethod: 'courier',
          ...(byDistrict ? { districtId: district.id } : { zone }),
        },
        _count: { _all: true },
      }),
    ]);
    for (const r of reserved) load.set(`${r.date}|${r.window}`, (load.get(`${r.date}|${r.window}`) ?? 0) + r.reserved);
    for (const o of orders) load.set(`${o.slotDate}|${o.slotWindow}`, (load.get(`${o.slotDate}|${o.slotWindow}`) ?? 0) + o._count._all);
  }

  const slots: Slot[] = [];
  for (const date of wanted) {
    for (const window of RULES.slotWindows) {
      const [from, to] = window.split('-');
      // DLV-11: measured to the START of the slot. BUG-DLV-05 (1.2): to its END.
      const edge = bakuInstant(date, bug('BUG-DLV-05') ? to : from);
      const leadOk = edge.getTime() - args.now.getTime() >= RULES.slotLeadMinutes * 60_000;
      const full = (load.get(`${date}|${window}`) ?? 0) >= RULES.slotCapacity;
      slots.push({ date, window, available: leadOk && !full, full });
    }
  }
  return slots;
}

export async function assertSlot(db: Db, args: { tenantId: string; district: DistrictRef; now: Date; slot: { date: string; window: string } | null | undefined }) {
  if (!args.slot?.date || !args.slot.window) throw msgError(422, 'SLOT_REQUIRED', 'MSG-30', 'slot');
  const slots = await deliverySlots(db, { tenantId: args.tenantId, district: args.district, now: args.now, date: args.slot.date });
  const found = slots.find((s) => s.window === args.slot!.window);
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

/** DLV-7: surcharge by weight (≤ 5 kg 0.00, ≤ 15 kg 2.00, ≤ 30 kg 5.00). */
export function weightSurcharge(weightKg: number): Qepik {
  return toQ(WEIGHT_SURCHARGE.find((w) => weightKg <= w.upToKg)?.fee ?? 0);
}

/**
 * DLV-7/DLV-8: base tariff of the zone (0 in zones A/B when the items after the promo discount are ≥ 30 ₼)
 * + weight surcharge (always); heavier than 30 kg → courier unavailable (MSG-29).
 */
export async function quoteDelivery(
  db: Db,
  args: { tenantId: string; districtId: string; weightKg: number; subtotal: Qepik; discount: Qepik },
): Promise<DeliveryQuote & { districtId: string; district: DistrictRef }> {
  const district = await db.district.findFirst({ where: { OR: [{ id: args.districtId }, { code: args.districtId }], tenantId: args.tenantId } });
  if (!district) throw unprocessable('DISTRICT_NOT_FOUND', 'Unknown district', 'districtId');
  const ref = { id: district.id, code: district.code, zone: district.zone };
  const zone = zoneOf(ref);
  // DLV-7: 30 kg inclusive. BUG-DLV-02: `weight >= 30` instead of `weight > 30`.
  const tooHeavy = bug('BUG-DLV-02') ? args.weightKg >= RULES.maxWeightKg : args.weightKg > RULES.maxWeightKg;
  if (tooHeavy) {
    return { districtId: district.id, district: ref, zone, baseFee: 0, weightFee: 0, fee: 0, isFreeBase: false, deliverable: false };
  }
  const tariff = await db.deliveryTariff.findFirst({ where: { tenantId: args.tenantId, zone } });
  const base = toQ(tariff?.baseFee ?? 0);
  let weightFee = weightSurcharge(args.weightKg);

  // BUG-CART-05: the free-delivery threshold is compared with the subtotal BEFORE the promo discount.
  const itemsTotal = bug('BUG-CART-05') ? args.subtotal : args.subtotal - args.discount;
  const isFreeBase = RULES.freeDeliveryZones.includes(zone) && itemsTotal >= RULES.freeDeliveryFrom * 100;
  // BUG-DLV-04 (1.1): with free delivery the function returns fee = 0 before weightSurcharge() is added.
  if (isFreeBase && bug('BUG-DLV-04')) weightFee = 0;
  const baseFee = isFreeBase ? 0 : base;
  return { districtId: district.id, district: ref, zone, baseFee, weightFee, fee: baseFee + weightFee, isFreeBase, deliverable: true };
}
