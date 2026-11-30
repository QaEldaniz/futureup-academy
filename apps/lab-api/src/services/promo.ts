import { bug } from '@futureup/lab-bugs';
import type { Prisma, PrismaClient } from '../db.js';
import { msgError } from '../lib/errors.js';
import { moneyText } from '../lib/messages.js';
import { toQ, type Qepik } from '../lib/money.js';

type Db = PrismaClient | Prisma.TransactionClient;
export type PromoRow = Prisma.PromoCodeGetPayload<object>;

/** A cart line as the promo rules see it. */
export interface PromoLine {
  lineTotal: Qepik;
  categorySlug: string;
  /** Has a seller discount (oldPrice set). */
  discounted: boolean;
}

/** PROMO-9: lines the promo applies to (category restriction, "not combined with seller discount"). */
export function eligibleLines(promo: Pick<PromoRow, 'categorySlug' | 'excludeDiscounted'>, lines: PromoLine[]): PromoLine[] {
  // BUG-CART-11: the category of the promo is ignored. BUG-CART-10 (1.2): the "non-stackable" flag is not passed on.
  const byCategory = !!promo.categorySlug && !bug('BUG-CART-11');
  const noSellerDiscount = promo.excludeDiscounted && !bug('BUG-CART-10');
  return lines.filter((l) => (!byCategory || l.categorySlug === promo.categorySlug) && (!noSellerDiscount || !l.discounted));
}

const sum = (lines: PromoLine[]) => lines.reduce((s, l) => s + l.lineTotal, 0);

/** PROMO-7: usages are the rows of the redemption log (DATA-6), including the historic ones of the seed. */
export async function promoUsage(db: Db, tenantId: string, promoId: string) {
  return db.promoRedemption.count({ where: { tenantId, promoCodeId: promoId } });
}

/**
 * Checks whether a promo code may be applied by this buyer to these lines (PROMO-3…PROMO-9) and returns the
 * discount in qəpik. Throws ApiError with the SRS message (MSG-23…MSG-28).
 */
export async function validatePromo(
  db: Db,
  args: { tenantId: string; userId: string; promo: PromoRow; lines: PromoLine[]; now: Date },
): Promise<Qepik> {
  const { tenantId, userId, promo, lines, now } = args;
  const field = 'code';

  if (!promo.isActive) throw msgError(422, 'PROMO_EXPIRED', 'MSG-23', field);
  // PROMO-6: validity window, inclusive, Baku time (stored as instants).
  // BUG-CART-08: only the start of the window is checked, validTo is ignored.
  if (now < promo.validFrom || (!bug('BUG-CART-08') && now > promo.validTo)) throw msgError(422, 'PROMO_EXPIRED', 'MSG-23', field);

  const eligible = eligibleLines(promo, lines);
  const eligibleSum = sum(eligible);
  if (!eligible.length || eligibleSum <= 0) throw msgError(422, 'PROMO_NO_ELIGIBLE_ITEMS', 'MSG-28', field);
  // PROMO-8: the minimum is compared with the eligible lines before the discount.
  // BUG-CART-11: … with the whole cart subtotal instead.
  const minBase = bug('BUG-CART-11') ? sum(lines) : eligibleSum;
  if (promo.minOrder !== null && minBase < toQ(promo.minOrder)) {
    throw msgError(422, 'PROMO_MIN_ORDER', 'MSG-25', field, { x: moneyText(toQ(promo.minOrder), true) });
  }
  // PROMO-5: first-order promo — the buyer must have no delivered orders.
  if (promo.firstOrderOnly && !bug('BUG-CART-07')) {
    // (BUG-CART-07: the delivered-orders check is skipped; only the per-user limit below remains.)
    const delivered = await db.order.count({ where: { tenantId, userId, status: 'delivered' } });
    if (delivered > 0) throw msgError(422, 'PROMO_FIRST_ORDER_ONLY', 'MSG-24', field);
  }
  // PROMO-7: limits (a usage is counted when an order with the promo becomes paid).
  if (promo.perUserLimit !== null) {
    const used = await db.promoRedemption.count({ where: { tenantId, userId, promoCodeId: promo.id } });
    if (used >= promo.perUserLimit) throw msgError(422, 'PROMO_USER_LIMIT', 'MSG-26', field);
  }
  if (promo.usageLimit !== null) {
    const used = await promoUsage(db, tenantId, promo.id);
    // BUG-CART-15: off-by-one — `used > limit` instead of `used >= limit`, the 101st usage passes.
    const exhausted = bug('BUG-CART-15') ? used > promo.usageLimit : used >= promo.usageLimit;
    if (exhausted) throw msgError(422, 'PROMO_USAGE_LIMIT', 'MSG-27', field);
  }
  return discountFor(promo, eligibleSum);
}

/** PROMO-3 / PROMO-4: percent of eligible items (rounded once, half-up, capped) or fixed amount ≤ eligible. */
export function discountFor(promo: Pick<PromoRow, 'type' | 'value' | 'maxDiscount'>, eligible: Qepik): Qepik {
  let d: Qepik;
  if (promo.type === 'percent') {
    const exact = (eligible * Number(promo.value.toString())) / 100;
    // GEN-3 half-up. BUG-CART-17: the third decimal is cut off (floor): 2.325 → 2.32.
    d = bug('BUG-CART-17') ? Math.floor(exact + 1e-9) : Math.round(exact);
  } else {
    d = toQ(promo.value);
  }
  // BUG-CART-09: promo.maxDiscount is never used.
  if (promo.maxDiscount !== null && !bug('BUG-CART-09')) d = Math.min(d, toQ(promo.maxDiscount));
  return Math.max(0, Math.min(d, eligible));
}

/** PROMO-2: case-insensitive, surrounding spaces ignored. Unknown → 404 MSG-22. */
export async function findPromo(db: Db, tenantId: string, code: string): Promise<PromoRow> {
  // BUG-CART-02: WHERE code = $1 with the code exactly as typed (no upper(trim(…))).
  const key = bug('BUG-CART-02') ? code : code.trim().toUpperCase();
  const promo = await db.promoCode.findUnique({ where: { tenantId_code: { tenantId, code: key } } });
  if (!promo) throw msgError(404, 'PROMO_NOT_FOUND', 'MSG-22', 'code');
  return promo;
}
