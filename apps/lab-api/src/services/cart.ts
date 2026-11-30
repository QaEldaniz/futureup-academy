import type { Prisma, PrismaClient } from '../db.js';
import { ApiError } from '../lib/errors.js';
import { pick, type Lang } from '../lib/i18n.js';
import { fromQ, toQ, type Qepik } from '../lib/money.js';
import { RULES } from '../seed/data.js';
import { validatePromo, type PromoLine } from './promo.js';

type Db = PrismaClient | Prisma.TransactionClient;

const cartInclude = {
  items: { include: { product: { include: { stock: true, category: true } } }, orderBy: { addedAt: 'asc' } },
  promoCode: true,
} satisfies Prisma.CartInclude;

export type CartWithItems = Prisma.CartGetPayload<{ include: typeof cartInclude }>;

export async function getCart(db: Db, tenantId: string, userId: string): Promise<CartWithItems> {
  const existing = await db.cart.findFirst({ where: { tenantId, userId }, include: cartInclude });
  if (existing) return existing;
  return db.cart.create({ data: { tenantId, userId }, include: cartInclude });
}

export function promoLines(cart: CartWithItems): PromoLine[] {
  return cart.items.map((i) => ({
    lineTotal: toQ(i.product.price) * i.quantity,
    categorySlug: i.product.category.slug,
    discounted: i.product.oldPrice !== null,
  }));
}

export interface CartTotals {
  subtotal: Qepik;
  discount: Qepik;
  weightKg: number;
  itemsCount: number;
  promoValid: boolean;
  warnings: Array<{ code: string; message: string; productId?: string }>;
}

/** Recomputes totals; a promo that no longer applies gives 0 discount and a warning (PROMO-10). */
export async function cartTotals(db: Db, cart: CartWithItems, tenantId: string, userId: string, now: Date): Promise<CartTotals> {
  const warnings: CartTotals['warnings'] = [];
  let subtotal = 0;
  let weight = 0;
  let itemsCount = 0;
  for (const item of cart.items) {
    subtotal += toQ(item.product.price) * item.quantity;
    weight += Number(item.product.weightKg) * item.quantity;
    itemsCount += item.quantity;
    const available = item.product.stock?.quantity ?? 0;
    if (!item.product.isActive || available < item.quantity) {
      warnings.push({ code: 'OUT_OF_STOCK', message: `Only ${available} unit(s) of ${item.product.sku} left`, productId: item.productId });
    }
  }
  let discount = 0;
  let promoValid = false;
  if (cart.promoCode) {
    try {
      discount = await validatePromo(db, { tenantId, userId, promo: cart.promoCode, lines: promoLines(cart), now });
      promoValid = true;
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      warnings.push({ code: e.code, message: e.message });
    }
  }
  return { subtotal, discount, weightKg: Math.round(weight * 1000) / 1000, itemsCount, promoValid, warnings };
}

export function cartDto(cart: CartWithItems, totals: CartTotals, lang: Lang) {
  return {
    items: cart.items.map((i) => ({
      productId: i.productId,
      sku: i.product.sku,
      name: pick(i.product, 'name', lang),
      unitPrice: fromQ(toQ(i.product.price)),
      quantity: i.quantity,
      lineTotal: fromQ(toQ(i.product.price) * i.quantity),
      weightKg: Math.round(Number(i.product.weightKg) * i.quantity * 1000) / 1000,
      available: i.product.stock?.quantity ?? 0,
    })),
    promo: cart.promoCode
      ? {
          code: cart.promoCode.code,
          type: cart.promoCode.type,
          value: Number(cart.promoCode.value),
          description: cart.promoCode.descriptionRu,
        }
      : null,
    subtotal: fromQ(totals.subtotal),
    discount: fromQ(totals.discount),
    total: fromQ(totals.subtotal - totals.discount),
    itemsCount: totals.itemsCount,
    weightKg: totals.weightKg,
    minOrder: fromQ(RULES.minOrder * 100),
    freeDeliveryFrom: fromQ(RULES.freeDeliveryFrom * 100),
    warnings: totals.warnings,
  };
}

export async function cartResponse(db: Db, tenantId: string, userId: string, lang: Lang, now: Date) {
  const cart = await getCart(db, tenantId, userId);
  const totals = await cartTotals(db, cart, tenantId, userId, now);
  return cartDto(cart, totals, lang);
}
