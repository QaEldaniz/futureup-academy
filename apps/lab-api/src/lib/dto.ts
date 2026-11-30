import type { Prisma, Tenant } from '../db.js';
import type { Environment } from '@futureup/lab-bugs';
import { pick, type Lang } from './i18n.js';
import { fromQ, toQ } from './money.js';

export function tenantDto(t: Tenant, effectiveEnvironment: Environment) {
  return {
    id: t.id,
    name: t.name,
    kind: t.kind,
    release: t.release,
    environment: t.environment,
    effectiveEnvironment,
    createdAt: t.createdAt,
    resetAt: t.resetAt,
  };
}

export function userDto(u: { id: string; email: string; name: string; phone: string | null; birthDate: Date | null; createdAt: Date }) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    phone: u.phone,
    birthDate: u.birthDate ? u.birthDate.toISOString().slice(0, 10) : null,
    createdAt: u.createdAt,
  };
}

export const productInclude = { stock: true, category: true, seller: { include: { district: true } } } satisfies Prisma.ProductInclude;
export type ProductRow = Prisma.ProductGetPayload<{ include: typeof productInclude }>;

export function productSummaryDto(p: ProductRow, lang: Lang) {
  const stock = p.stock?.quantity ?? 0;
  return {
    id: p.id,
    sku: p.sku,
    name: pick(p, 'name', lang),
    price: fromQ(toQ(p.price)),
    oldPrice: p.oldPrice === null ? null : fromQ(toQ(p.oldPrice)),
    currency: 'AZN',
    rating: Number(p.rating),
    reviewsCount: p.reviewsCount,
    weightKg: Number(p.weightKg),
    inStock: p.isActive && stock > 0,
    stock,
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
  history: { orderBy: { createdAt: 'asc' } },
} satisfies Prisma.OrderInclude;
export type OrderRow = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

export function orderDto(o: OrderRow, lang: Lang) {
  const payment = o.payments[0];
  return {
    id: o.id,
    number: o.number,
    status: o.status,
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
    total: fromQ(toQ(o.total)),
    weightKg: Number(o.weightKg),
    promoCode: o.promoCode,
    district: { id: o.district.id, name: pick(o.district, 'name', lang), zone: o.district.zone },
    street: o.street,
    apartment: o.apartment,
    comment: o.comment,
    slot: { date: o.slotDate, window: o.slotWindow },
    payment: payment
      ? { method: payment.method, status: payment.status, amount: fromQ(toQ(payment.amount)), cardLast4: payment.cardLast4 }
      : null,
    history: o.history.map((h) => ({ from: h.fromStatus, to: h.toStatus, reason: h.reason, at: h.createdAt })),
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
  };
}
