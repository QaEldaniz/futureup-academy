import { bug } from '@futureup/lab-bugs';
import type { Prisma, PrismaClient } from '../db.js';
import { availableOf, discountPercent } from '../lib/dto.js';
import { ApiError } from '../lib/errors.js';
import { pick, type Lang } from '../lib/i18n.js';
import { msg, moneyText } from '../lib/messages.js';
import { fromQ, qToDecimalString, toQ, type Qepik } from '../lib/money.js';
import { RULES } from '../seed/data.js';
import { validatePromo, type PromoLine } from './promo.js';

type Db = PrismaClient | Prisma.TransactionClient;

export const cartInclude = {
  items: { include: { product: { include: { stock: true, category: true } } }, orderBy: { addedAt: 'asc' } },
  promos: { include: { promoCode: true }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.CartInclude;

export type CartWithItems = Prisma.CartGetPayload<{ include: typeof cartInclude }>;
type CartProduct = CartWithItems['items'][number]['product'];

export async function getCart(db: Db, tenantId: string, userId: string): Promise<CartWithItems> {
  const existing = await db.cart.findFirst({ where: { tenantId, userId }, include: cartInclude });
  if (existing) return existing;
  return db.cart.create({ data: { tenantId, userId }, include: cartInclude });
}

/**
 * CART-4: the price of a cart line is the current catalog price (already with the seller discount).
 * BUG-CART-16: the seller discount is applied once more on top of the already reduced price (18.00 × 0.8 = 14.40).
 */
export function cartUnitPrice(p: Pick<CartProduct, 'price' | 'oldPrice'>): Qepik {
  const price = toQ(p.price);
  if (bug('BUG-CART-16')) {
    const pct = discountPercent(p.price, p.oldPrice);
    if (pct) return Math.round((price * (100 - pct)) / 100);
  }
  return price;
}

export interface CartLine {
  productId: string;
  sku: string;
  name: string;
  unitPrice: Qepik;
  quantity: number;
  lineTotal: Qepik;
  weightKg: number;
  available: number;
  /** CART-11: available 0 — the line is shown «Нет в наличии», not counted and not ordered. */
  outOfStock: boolean;
  categorySlug: string;
  discounted: boolean;
}

export interface AppliedPromo {
  id: string;
  promoCodeId: string;
  code: string;
  type: string;
  value: number;
  description: string;
  discount: Qepik;
}

export interface CartState {
  lines: CartLine[];
  promos: AppliedPromo[];
  subtotal: Qepik;
  discount: Qepik;
  /** Subtotal − promo discount (delivery is added at checkout). */
  itemsTotal: Qepik;
  weightKg: number;
  itemsCount: number;
  /** CART-7: the checkout button is enabled. */
  canCheckout: boolean;
  minOrderMessage: string | null;
  /** How much is missing to the minimum order (MSG-21 {x}). */
  minOrderShortfall: Qepik;
  warnings: Array<{ code: string; message: string; productId?: string }>;
}

export function linesOf(cart: CartWithItems, lang: Lang, priceOverride?: Map<string, Qepik>): CartLine[] {
  return cart.items.map((i) => {
    const unit = priceOverride?.get(i.productId) ?? cartUnitPrice(i.product);
    const available = availableOf(i.product);
    return {
      productId: i.productId,
      sku: i.product.sku,
      name: pick(i.product, 'name', lang),
      unitPrice: unit,
      quantity: i.quantity,
      lineTotal: unit * i.quantity,
      weightKg: Math.round(Number(i.product.weightKg) * i.quantity * 1000) / 1000,
      available,
      outOfStock: available <= 0,
      categorySlug: i.product.category.slug,
      discounted: i.product.oldPrice !== null,
    };
  });
}

export const promoLinesOf = (lines: CartLine[]): PromoLine[] =>
  lines.filter((l) => !l.outOfStock).map((l) => ({ lineTotal: l.lineTotal, categorySlug: l.categorySlug, discounted: l.discounted }));

/**
 * Recomputes the cart (CART-4…CART-11, PROMO-10). Side effects, like the real shop:
 * - a promo that no longer applies is removed with its message (PROMO-10);
 * - a changed price is reported once (MSG-35) and remembered as seen (CART-8).
 * `persist: false` — read-only evaluation (checkout preview inside a transaction does its own writes).
 */
export async function evaluateCart(
  db: Db,
  cart: CartWithItems,
  args: { tenantId: string; userId: string; now: Date; lang: Lang; persist?: boolean; priceOverride?: Map<string, Qepik> },
): Promise<CartState> {
  const { tenantId, userId, now, lang } = args;
  const persist = args.persist ?? true;
  const warnings: CartState['warnings'] = [];
  const lines = linesOf(cart, lang, args.priceOverride);

  // CART-8: price changed since the buyer last saw the line → MSG-35 once, then the new price is "seen".
  const changedSince = new Map<string, Date>();
  for (const item of cart.items) {
    const line = lines.find((l) => l.productId === item.productId)!;
    if (item.seenPrice !== null && toQ(item.seenPrice) !== line.unitPrice) {
      warnings.push({
        code: 'PRICE_CHANGED',
        productId: item.productId,
        message: msg('MSG-35', lang, { name: line.name, old: moneyText(toQ(item.seenPrice)), new: moneyText(line.unitPrice) }),
      });
      if (persist) await db.cartItem.update({ where: { id: item.id }, data: { seenPrice: qToDecimalString(line.unitPrice) } });
    }
    if (item.product.priceChangedAt) changedSince.set(item.productId, item.product.priceChangedAt);
  }

  let subtotal = 0;
  let weight = 0;
  let itemsCount = 0;
  for (const l of lines) {
    if (l.outOfStock) {
      warnings.push({ code: 'OUT_OF_STOCK', productId: l.productId, message: msg('MSG-20', lang, { n: 0 }) });
      continue;
    }
    if (l.available < l.quantity) warnings.push({ code: 'OUT_OF_STOCK', productId: l.productId, message: msg('MSG-20', lang, { n: l.available }) });
    subtotal += l.lineTotal;
    weight += l.weightKg;
    itemsCount += l.quantity;
  }

  // PROMO-10: the promo is re-checked on every change of the cart and of the prices.
  const promos: AppliedPromo[] = [];
  const pLines = promoLinesOf(lines);
  for (const cp of cart.promos) {
    const base = {
      id: cp.id,
      promoCodeId: cp.promoCodeId,
      code: cp.promoCode.code,
      type: cp.promoCode.type,
      value: Number(cp.promoCode.value),
      description: cp.promoCode.descriptionRu,
    };
    // BUG-CART-12: after a price change the promo is not re-validated — the discount computed at «Применить» stays.
    const priceChangedAfterApply = [...changedSince.values()].some((d) => d > cp.createdAt);
    if (bug('BUG-CART-12') && priceChangedAfterApply) {
      promos.push({ ...base, discount: toQ(cp.discount) });
      continue;
    }
    try {
      const discount = await validatePromo(db, { tenantId, userId, promo: cp.promoCode, lines: pLines, now });
      promos.push({ ...base, discount });
      if (persist && toQ(cp.discount) !== discount) await db.cartPromo.update({ where: { id: cp.id }, data: { discount: qToDecimalString(discount) } });
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      warnings.push({ code: e.code, message: `${cp.promoCode.code}: ${e.localizedMessage(lang)}` });
      if (persist) await db.cartPromo.delete({ where: { id: cp.id } }).catch(() => undefined);
    }
  }
  const discount = Math.min(
    subtotal,
    promos.reduce((s, p) => s + p.discount, 0),
  );
  const itemsTotal = subtotal - discount;
  // CART-7: the minimum is checked on the items after the promo discount (delivery excluded).
  // BUG-CART-04 (1.1): checkMinOrder(cart.subtotal) — before the discount.
  const minBase = bug('BUG-CART-04') ? subtotal : itemsTotal;
  const minOk = minBase >= RULES.minOrder * 100;
  return {
    lines,
    promos,
    subtotal,
    discount,
    itemsTotal,
    weightKg: Math.round(weight * 1000) / 1000,
    itemsCount,
    canCheckout: itemsCount > 0 && minOk,
    minOrderMessage: itemsCount > 0 && !minOk ? msg('MSG-21', lang, { x: moneyText(RULES.minOrder * 100 - itemsTotal, true) }) : null,
    minOrderShortfall: Math.max(0, RULES.minOrder * 100 - itemsTotal),
    warnings,
  };
}

export function cartDto(state: CartState, notice?: string | null) {
  const first = state.promos[0];
  return {
    items: state.lines.map((l) => ({
      productId: l.productId,
      sku: l.sku,
      name: l.name,
      unitPrice: fromQ(l.unitPrice),
      quantity: l.quantity,
      lineTotal: fromQ(l.lineTotal),
      weightKg: l.weightKg,
      available: l.available,
      outOfStock: l.outOfStock,
    })),
    promo: first ? { code: first.code, type: first.type, value: first.value, description: first.description, discount: fromQ(first.discount) } : null,
    promos: state.promos.map((p) => ({ code: p.code, type: p.type, value: p.value, description: p.description, discount: fromQ(p.discount) })),
    subtotal: fromQ(state.subtotal),
    discount: fromQ(state.discount),
    total: fromQ(state.itemsTotal),
    /** CART-6: delivery is calculated at checkout («рассчитывается при оформлении»). */
    delivery: null,
    itemsCount: state.itemsCount,
    weightKg: state.weightKg,
    minOrder: fromQ(RULES.minOrder * 100),
    freeDeliveryFrom: fromQ(RULES.freeDeliveryFrom * 100),
    canCheckout: state.canCheckout,
    minOrderMessage: state.minOrderMessage,
    warnings: state.warnings,
    notice: notice ?? null,
  };
}

export async function cartResponse(db: Db, tenantId: string, userId: string, lang: Lang, now: Date, notice?: string | null) {
  const cart = await getCart(db, tenantId, userId);
  const state = await evaluateCart(db, cart, { tenantId, userId, now, lang });
  return cartDto(state, notice);
}
