import { bug } from '@futureup/lab-bugs';
import type { Prisma, PrismaClient } from '../db.js';
import { ApiError, unprocessable } from '../lib/errors.js';
import { percentOf, toQ, type Qepik } from '../lib/money.js';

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
export function eligibleTotal(promo: Pick<PromoRow, 'categorySlug' | 'excludeDiscounted'>, lines: PromoLine[]): Qepik {
  return lines
    .filter((l) => (!promo.categorySlug || l.categorySlug === promo.categorySlug) && (!promo.excludeDiscounted || !l.discounted))
    .reduce((s, l) => s + l.lineTotal, 0);
}

/**
 * Checks whether a promo code may be applied by this buyer to these lines (PROMO-2…PROMO-9).
 * Throws ApiError with a precise code; returns the discount in qəpik.
 */
export async function validatePromo(
  db: Db,
  args: { tenantId: string; userId: string; promo: PromoRow; lines: PromoLine[]; now: Date },
): Promise<Qepik> {
  const { tenantId, userId, promo, lines, now } = args;
  const field = 'code';

  if (!promo.isActive) throw unprocessable('PROMO_INACTIVE', 'Promo code is disabled', field);
  // PROMO-6: validity window, inclusive, Baku time (stored as instants).
  if (now < promo.validFrom || now > promo.validTo) throw unprocessable('PROMO_EXPIRED', 'Promo code is not valid at this time', field);

  const eligible = eligibleTotal(promo, lines);
  if (eligible <= 0) throw unprocessable('PROMO_NO_ELIGIBLE_ITEMS', 'No items in the cart qualify for this promo code', field);
  // PROMO-8: minimum is compared with eligible items before the discount.
  if (promo.minOrder !== null && eligible < toQ(promo.minOrder)) {
    throw unprocessable('PROMO_MIN_ORDER', `Promo code requires eligible items for at least ${promo.minOrder.toFixed(2)} AZN`, field);
  }
  // PROMO-5: first-order promo — the buyer must have no delivered orders.
  if (promo.firstOrderOnly && !bug('BUG-CART-07')) {
    // (BUG-CART-07: the delivered-orders check is skipped; only the per-user limit below remains.)
    const delivered = await db.order.count({ where: { tenantId, userId, status: 'delivered' } });
    if (delivered > 0) throw unprocessable('PROMO_FIRST_ORDER_ONLY', 'Promo code is valid for the first order only', field);
  }
  // PROMO-7: limits (usage is counted when an order with the promo becomes paid).
  if (promo.perUserLimit !== null) {
    const used = await db.promoRedemption.count({ where: { tenantId, userId, promoCodeId: promo.id } });
    if (used >= promo.perUserLimit) throw unprocessable('PROMO_USER_LIMIT', 'You have already used this promo code', field);
  }
  if (promo.usageLimit !== null && promo.usedCount >= promo.usageLimit) {
    throw unprocessable('PROMO_USAGE_LIMIT', 'Promo code usage limit reached', field);
  }
  return discountFor(promo, eligible);
}

/** PROMO-3 / PROMO-4: percent of eligible items (rounded once, half-up, capped) or fixed amount ≤ eligible. */
export function discountFor(promo: Pick<PromoRow, 'type' | 'value' | 'maxDiscount'>, eligible: Qepik): Qepik {
  let d = promo.type === 'percent' ? percentOf(eligible, Number(promo.value.toString())) : toQ(promo.value);
  if (promo.maxDiscount !== null) d = Math.min(d, toQ(promo.maxDiscount));
  return Math.max(0, Math.min(d, eligible));
}

/** PROMO-2: case-insensitive, surrounding spaces ignored. */
export async function findPromo(db: Db, tenantId: string, code: string): Promise<PromoRow> {
  const promo = await db.promoCode.findUnique({ where: { tenantId_code: { tenantId, code: code.trim().toUpperCase() } } });
  if (!promo) throw new ApiError(404, 'PROMO_NOT_FOUND', 'Promo code not found', 'code');
  return promo;
}
