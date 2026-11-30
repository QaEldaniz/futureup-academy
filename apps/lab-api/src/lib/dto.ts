import type { OrderStatus, Prisma, Tenant } from '../db.js';
import { bug, type Environment } from '@futureup/lab-bugs';
import { pick, type Lang } from './i18n.js';
import { fromQ, toQ } from './money.js';
import { isoBaku } from './time.js';
import { uiFeatures } from './ui-features.js';

export function tenantDto(t: Tenant, effectiveEnvironment: Environment, activeBugs?: Set<string>) {
  return {
    id: t.id,
    name: t.name,
    kind: t.kind,
    release: t.release,
    environment: t.environment,
    effectiveEnvironment,
    createdAt: t.createdAt,
    resetAt: t.resetAt,
    // Opaque UI switches for the storefront (never bug ids or titles).
    ...(activeBugs ? { features: uiFeatures(activeBugs) } : {}),
  };
}

export function userDto(u: {
  id: string;
  email: string;
  name: string;
  firstName?: string;
  lastName?: string;
  role?: string;
  phone: string | null;
  birthDate: Date | null;
  createdAt: Date;
}) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    firstName: u.firstName ?? '',
    lastName: u.lastName ?? '',
    role: u.role ?? 'buyer',
    phone: u.phone,
    birthDate: u.birthDate ? u.birthDate.toISOString().slice(0, 10) : null,
    createdAt: isoBaku(u.createdAt),
  };
}

export const productInclude = { stock: true, category: true, seller: { include: { district: true } } } satisfies Prisma.ProductInclude;
export type ProductRow = Prisma.ProductGetPayload<{ include: typeof productInclude }>;

/** CAT-3 / ORD-7: what can be bought now = stock − reserved by unpaid orders (never negative on screen). */
export function availableOf(p: { isActive?: boolean; stock: { quantity: number; reserved: number } | null }): number {
  if (p.isActive === false || !p.stock) return 0;
  return Math.max(0, p.stock.quantity - p.stock.reserved);
}

/** CAT-4: −N% badge, half-up. */
export function discountPercent(price: { toString(): string }, oldPrice: { toString(): string } | null): number | null {
  if (oldPrice === null) return null;
  const o = toQ(oldPrice);
  const n = toQ(price);
  if (o <= 0 || n >= o) return null;
  return Math.round(((o - n) * 100) / o);
}

export function productSummaryDto(p: ProductRow, lang: Lang) {
  const available = availableOf(p);
  return {
    id: p.id,
    sku: p.sku,
    name: pick(p, 'name', lang),
    price: fromQ(toQ(p.price)),
    oldPrice: p.oldPrice === null ? null : fromQ(toQ(p.oldPrice)),
    discountPercent: discountPercent(p.price, p.oldPrice),
    currency: 'AZN',
    rating: Number(p.rating),
    reviewsCount: p.reviewsCount,
    weightKg: Number(p.weightKg),
    inStock: available > 0,
    stock: available,
    imageUrl: p.imageUrl,
    category: { id: p.category.id, slug: p.category.slug, name: pick(p.category, 'name', lang), icon: p.category.icon },
    seller: { id: p.seller.id, name: p.seller.name, district: p.seller.district ? pick(p.seller.district, 'name', lang) : '' },
  };
}

export function productDetailDto(p: ProductRow, lang: Lang) {
  return {
    ...productSummaryDto(p, lang),
    names: { az: p.nameAz, ru: p.nameRu, en: p.nameEn },
    description: pick(p, 'description', lang),
    seller: {
      id: p.seller.id,
      name: p.seller.name,
      rating: Number(p.seller.rating),
      phone: p.seller.phone,
      district: p.seller.district ? pick(p.seller.district, 'name', lang) : '',
    },
  };
}

export const orderInclude = {
  items: true,
  district: true,
  payments: { orderBy: { createdAt: 'desc' } },
  refunds: { orderBy: { createdAt: 'asc' } },
  history: { orderBy: { createdAt: 'asc' } },
} satisfies Prisma.OrderInclude;
export type OrderRow = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

/** DATA-4: what the buyer is shown — total = subtotal − discount + delivery_fee (computed, not read from orders.total). */
export function shownTotal(o: { subtotal: { toString(): string }; discount: { toString(): string }; deliveryFee: { toString(): string } }) {
  return toQ(o.subtotal) - toQ(o.discount) + toQ(o.deliveryFee);
}

/** ORD-10 «Статус платежа»: the latest successful / refunded payment wins over declined attempts. */
function paymentOf(o: OrderRow) {
  return o.payments.find((p) => p.status === 'succeeded' || p.status === 'refunded') ?? o.payments[0];
}

/** ORD-4: statuses in which the buyer sees «Отменить заказ» and may call POST /orders/{id}/cancel. */
export function buyerCancellable(): OrderStatus[] {
  const list: OrderStatus[] = ['created', 'paid'];
  // BUG-ORD-01: the buyer can also cancel orders that are being assembled or already on the way.
  if (bug('BUG-ORD-01')) list.push('assembling', 'delivering');
  return list;
}

export function orderDto(o: OrderRow, lang: Lang) {
  const payment = paymentOf(o);
  return {
    id: o.id,
    number: o.number,
    status: o.status,
    deliveryMethod: o.deliveryMethod,
    items: o.items.map((i) => ({
      productId: i.productId,
      sku: i.sku,
      name: i.name,
      unitPrice: fromQ(toQ(i.unitPrice)),
      quantity: i.quantity,
      lineTotal: fromQ(toQ(i.lineTotal)),
    })),
    subtotal: fromQ(toQ(o.subtotal)),
    discount: fromQ(toQ(o.discount)),
    deliveryFee: fromQ(toQ(o.deliveryFee)),
    total: fromQ(shownTotal(o)),
    weightKg: Number(o.weightKg),
    promoCode: o.promoCode,
    district: o.district ? { id: o.district.id, name: pick(o.district, 'name', lang), zone: o.zone ?? o.district.zone } : null,
    street: o.street,
    apartment: o.apartment,
    comment: o.comment,
    slot: o.slotDate && o.slotWindow ? { date: o.slotDate, window: o.slotWindow } : null,
    recipient: o.recipientName || o.recipientPhone ? { name: o.recipientName, phone: o.recipientPhone } : null,
    payment: payment
      ? { method: payment.method, status: payment.status, amount: fromQ(toQ(payment.amount)), cardLast4: payment.cardLast4, at: isoBaku(payment.createdAt) }
      : null,
    refunds: o.refunds.map((r) => ({ amount: fromQ(toQ(r.amount)), reason: r.reason, at: isoBaku(r.createdAt) })),
    history: o.history.map((h) => ({ from: h.fromStatus, to: h.toStatus, reason: h.reason, actor: h.actorRole, at: isoBaku(h.createdAt) })),
    canCancel: buyerCancellable().includes(o.status),
    canPay: o.status === 'created',
    payUntil: o.status === 'created' ? isoBaku(new Date(o.createdAt.getTime() + 15 * 60_000)) : null,
    deliveredAt: isoBaku(o.deliveredAt),
    createdAt: isoBaku(o.createdAt),
    updatedAt: isoBaku(o.updatedAt),
  };
}
