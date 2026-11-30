import { bug } from '@futureup/lab-bugs';
import type { FastifyRequest } from 'fastify';
import type { OrderStatus, Prisma, PrismaClient } from '../db.js';
import { orderInclude, shownTotal, type OrderRow } from '../lib/dto.js';
import { badRequest, conflict, msgError, notFound, unprocessable } from '../lib/errors.js';
import type { Lang } from '../lib/i18n.js';
import { logEvent, maskCard } from '../lib/log.js';
import { moneyText } from '../lib/messages.js';
import { qToDecimalString, toQ, type Qepik } from '../lib/money.js';
import { bakuDate, sleep } from '../lib/time.js';
import { normalizePhone } from '../lib/validators.js';
import { RULES } from '../seed/data.js';
import { evaluateCart, getCart } from './cart.js';
import { assertSlot, quoteDelivery, type DistrictRef } from './delivery.js';
import { consumeReserved, consumeUnreserved, releaseReservation, reserveStock, restock } from './stock.js';

type Db = PrismaClient | Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;

/** ORD-8: an unpaid order is cancelled 15 minutes after creation. */
export const PAY_MINUTES = 15;
export const TIMEOUT_REASON = 'payment timeout (ORD-8)';

/** ORD-15: test cards. Only these are accepted on the stand ("real cards are not accepted"). */
const APPROVED_CARDS = new Set(['4111111111111111', '5555555555554444']);
const DECLINED_CARD = '4000000000000002';

export function luhnValid(num: string): boolean {
  const digits = num.replace(/\s+/g, '');
  if (!/^\d{13,19}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

export type Actor = 'buyer' | 'seller_admin' | 'support' | 'gateway' | 'system';

async function recordStatus(tx: Tx, o: { tenantId: string; id: string }, from: OrderStatus | null, to: OrderStatus, actor: Actor, actorId: string | null, reason?: string) {
  await tx.orderStatusHistory.create({ data: { tenantId: o.tenantId, orderId: o.id, fromStatus: from, toStatus: to, actorRole: actor, actorId, reason: reason ?? null } });
}

/** ORD-8 "cron": cancels unpaid orders older than 15 minutes and releases their reservations (runs lazily per request). */
export async function expireUnpaid(db: PrismaClient, tenantId: string, now: Date) {
  // BUG-ORD-02: the expireReservations job is not registered in the stage scheduler — nothing ever expires.
  if (bug('BUG-ORD-02')) return;
  const limit = new Date(now.getTime() - PAY_MINUTES * 60_000);
  const stale = await db.order.findMany({ where: { tenantId, status: 'created', createdAt: { lt: limit } }, include: { items: true } });
  for (const o of stale) {
    await db.$transaction(async (tx) => {
      const moved = await tx.order.updateMany({ where: { id: o.id, tenantId, status: 'created' }, data: { status: 'cancelled' } });
      if (!moved.count) return;
      for (const i of o.items) await releaseReservation(tx, tenantId, i.productId, i.quantity);
      await recordStatus(tx, o, 'created', 'cancelled', 'system', null, TIMEOUT_REASON);
    });
  }
}

export interface CheckoutInput {
  deliveryMethod?: 'courier' | 'pickup';
  districtId?: string;
  street?: string;
  house?: string;
  apartment?: string;
  comment?: string;
  slot?: { date: string; window: string } | null;
  recipient?: { name?: string; phone?: string };
  /** What the storefront shows in the request; the server ignores it (ORD-11) — see BUG-ORD-13. */
  items?: Array<{ productId?: string; quantity?: number; unitPrice?: string | number }>;
}

export interface CheckoutContext {
  tenantId: string;
  userId: string;
  now: Date;
  lang: Lang;
}

/**
 * Validates the delivery step and computes the totals the buyer will pay (DLV-6, CART-6).
 * Used by POST /orders/preview («Далее») and POST /orders («Создать заказ»).
 */
export async function checkoutTotals(db: Db, c: CheckoutContext, b: CheckoutInput) {
  const cart = await getCart(db, c.tenantId, c.userId);
  // ORD-11: prices come from the catalog. BUG-ORD-13: a unitPrice sent by the client wins (prototype leftover).
  const override = new Map<string, Qepik>();
  if (bug('BUG-ORD-13') && Array.isArray(b.items)) {
    for (const it of b.items) {
      if (!it?.productId || it.unitPrice === undefined || it.unitPrice === null) continue;
      const line = cart.items.find((i) => i.productId === it.productId || i.product.sku === String(it.productId).toUpperCase() || i.product.sku === `FM-${it.productId}`);
      if (line) override.set(line.productId, toQ(String(it.unitPrice)));
    }
  }
  const state = await evaluateCart(db, cart, { tenantId: c.tenantId, userId: c.userId, now: c.now, lang: c.lang, persist: false, priceOverride: override });
  if (!state.itemsCount) throw unprocessable('CART_EMPTY', 'Cart is empty');
  // The cart (catalog prices) decides whether «Оформить заказ» is allowed (CART-7); the tampered prices only reach the totals.
  const gate = override.size ? await evaluateCart(db, cart, { tenantId: c.tenantId, userId: c.userId, now: c.now, lang: c.lang, persist: false }) : state;
  if (!gate.canCheckout) throw msgError(422, 'MIN_ORDER_NOT_REACHED', 'MSG-21', undefined, { x: moneyText(gate.minOrderShortfall, true) });

  const method = b.deliveryMethod ?? 'courier';
  let fee: Qepik = 0;
  let district: DistrictRef | null = null;
  let zone: string | null = null;
  if (method === 'courier') {
    if (!b.districtId) throw msgError(422, 'VALIDATION_ERROR', 'MSG-1', 'districtId');
    if (!b.street?.trim()) throw msgError(422, 'VALIDATION_ERROR', 'MSG-1', 'street');
    const q = await quoteDelivery(db, { tenantId: c.tenantId, districtId: b.districtId, weightKg: state.weightKg, subtotal: state.subtotal, discount: state.discount });
    if (!q.deliverable) throw msgError(422, 'OVERWEIGHT', 'MSG-29', 'deliveryMethod');
    await assertSlot(db, { tenantId: c.tenantId, district: q.district, now: c.now, slot: b.slot });
    fee = q.fee;
    district = q.district;
    zone = q.zone;
  }
  if ((b.comment ?? '').length > 200) throw unprocessable('VALIDATION_ERROR', 'Comment for the courier: up to 200 characters', 'comment');

  // DLV-3: recipient name and phone, from the profile by default; the phone by the ACC-4 rules.
  const user = await db.user.findFirst({ where: { id: c.userId, tenantId: c.tenantId } });
  const recipientName = (b.recipient?.name ?? user?.name ?? '').trim();
  const rawPhone = b.recipient?.phone ?? user?.phone ?? '';
  if (!recipientName) throw msgError(422, 'VALIDATION_ERROR', 'MSG-1', 'recipient.name');
  if (!rawPhone.trim()) throw msgError(422, 'VALIDATION_ERROR', 'MSG-1', 'recipient.phone');
  const recipientPhone = normalizePhone(rawPhone, 'checkout');
  if (!recipientPhone) throw msgError(422, 'VALIDATION_ERROR', 'MSG-5', 'recipient.phone');

  return { cart, state, method, fee, district, zone, recipientName, recipientPhone, total: state.itemsTotal + fee };
}

async function nextOrderNumber(tx: Tx, tenantId: string, now: Date) {
  // The tenant row is the per-tenant lock for the daily counter (ORD-1: FM-YYYYMMDD-NNNN by the Baku date).
  await tx.tenant.update({ where: { id: tenantId }, data: { orderSeq: { increment: 1 } } });
  const day = bakuDate(now).replace(/-/g, '');
  const prefix = `FM-${day}-`;
  const count = await tx.order.count({ where: { tenantId, number: { startsWith: prefix } } });
  return `${prefix}${String(count + 1).padStart(4, '0')}`;
}

/** POST /orders: creates an order in `created` and reserves the goods (ORD-7); payment is the next step. */
export async function placeOrder(db: PrismaClient, c: CheckoutContext, b: CheckoutInput): Promise<OrderRow> {
  return db.$transaction(
    async (tx) => {
      const t = await checkoutTotals(tx, c, b);
      const lines = t.state.lines.filter((l) => !l.outOfStock);
      for (const l of lines) {
        if (!(await reserveStock(tx, c.tenantId, l.productId, l.quantity))) {
          const s = await tx.stock.findFirst({ where: { tenantId: c.tenantId, productId: l.productId } });
          throw msgError(409, 'OUT_OF_STOCK', 'MSG-31', 'items', { name: l.name, n: Math.max(0, (s?.quantity ?? 0) - (s?.reserved ?? 0)) });
        }
      }
      const number = await nextOrderNumber(tx, c.tenantId, c.now);
      const promo = t.state.promos.map((p) => p.code).join(',') || null;
      // DATA-4: total = subtotal − discount + delivery_fee. BUG-ORD-09: the delivery fee is left out of orders.total.
      const storedTotal = bug('BUG-ORD-09') ? t.state.itemsTotal : t.total;
      const created = await tx.order.create({
        data: {
          tenantId: c.tenantId,
          number,
          userId: c.userId,
          status: 'created',
          deliveryMethod: t.method,
          districtId: t.district?.id ?? null,
          zone: t.zone,
          street: t.method === 'courier' ? [b.street?.trim(), b.house?.trim()].filter(Boolean).join(', ') : null,
          apartment: b.apartment?.trim() || null,
          comment: b.comment?.trim() || null,
          slotDate: t.method === 'courier' ? b.slot!.date : null,
          slotWindow: t.method === 'courier' ? b.slot!.window : null,
          recipientName: t.recipientName,
          recipientPhone: t.recipientPhone,
          promoCode: promo,
          subtotal: qToDecimalString(t.state.subtotal),
          discount: qToDecimalString(t.state.discount),
          deliveryFee: qToDecimalString(t.fee),
          total: qToDecimalString(storedTotal),
          weightKg: t.state.weightKg,
          createdAt: c.now,
          items: {
            create: lines.map((l) => ({
              tenantId: c.tenantId,
              productId: l.productId,
              sku: l.sku,
              name: l.name,
              unitPrice: qToDecimalString(l.unitPrice),
              quantity: l.quantity,
              lineTotal: qToDecimalString(l.lineTotal),
            })),
          },
        },
      });
      await tx.cartItem.deleteMany({ where: { cartId: t.cart.id, tenantId: c.tenantId, productId: { in: lines.map((l) => l.productId) } } });
      await tx.cartPromo.deleteMany({ where: { cartId: t.cart.id, tenantId: c.tenantId } });
      return tx.order.findUniqueOrThrow({ where: { id: created.id }, include: orderInclude });
    },
    { timeout: 20_000 },
  );
}

export interface CardInput {
  cardNumber?: string;
  expiry?: string;
  cvv?: string;
}

/** POST /orders/{id}/pay (ORD-15, ORD-16, API-29). */
export async function payOrder(db: PrismaClient, request: FastifyRequest, order: OrderRow, card: CardInput): Promise<OrderRow> {
  const { now } = request.lab!;
  const digits = (card.cardNumber ?? '').replace(/\s+/g, '');
  if (!luhnValid(digits)) throw badRequest('CARD_INVALID', 'Card number is invalid', 'cardNumber');
  const m = /^(0[1-9]|1[0-2])\/(\d{2})$/.exec(card.expiry ?? '');
  if (!m) throw badRequest('VALIDATION_ERROR', 'expiry must be MM/YY', 'expiry');
  if (!/^\d{3}$/.test(card.cvv ?? '')) throw badRequest('VALIDATION_ERROR', 'cvv must be 3 digits', 'cvv');
  if (new Date(Date.UTC(2000 + Number(m[2]), Number(m[1]), 1)) <= now) throw unprocessable('CARD_EXPIRED', 'Card has expired', 'expiry');
  if (digits !== DECLINED_CARD && !APPROVED_CARDS.has(digits)) throw unprocessable('CARD_NOT_TEST', 'Only test cards are accepted on the training stand', 'cardNumber');

  // ORD-16: only an order in `created` can be paid. BUG-ORD-14: a cancelled order is let through to the gateway.
  const payable: OrderStatus[] = bug('BUG-ORD-14') ? ['created', 'cancelled'] : ['created'];
  if (!payable.includes(order.status)) {
    const timedOut = order.status === 'cancelled' && order.history.some((h) => h.reason === TIMEOUT_REASON);
    if (timedOut) throw msgError(409, 'ORDER_EXPIRED', 'MSG-32');
    throw conflict('ORDER_NOT_PAYABLE', `Order in status "${order.status}" cannot be paid`);
  }
  const amount = shownTotal(order);
  const tenantId = order.tenantId;

  if (digits === DECLINED_CARD) {
    // LOG-4: masked. BUG-LOG-01: the catch branch logs the raw DTO.
    logEvent(
      request,
      'WARN',
      bug('BUG-LOG-01') ? `payment declined for card ${digits}, cvv=${card.cvv}` : `payment declined for card ${maskCard(digits)}`,
    );
    await db.$transaction(async (tx) => {
      await tx.payment.create({ data: { tenantId, orderId: order.id, method: 'card', status: 'declined', amount: qToDecimalString(amount), cardLast4: digits.slice(-4) } });
      // ORD-15: the order stays `created`, the buyer may retry with another card.
      // BUG-ORD-07 (1.0–1.1): onPaymentFailed moves the order to cancelled.
      if (bug('BUG-ORD-07') && order.status === 'created') {
        const moved = await tx.order.updateMany({ where: { id: order.id, tenantId, status: 'created' }, data: { status: 'cancelled' } });
        if (moved.count) {
          for (const i of order.items) await releaseReservation(tx, tenantId, i.productId, i.quantity);
          await recordStatus(tx, order, 'created', 'cancelled', 'gateway', null, 'payment declined');
        }
      }
    });
    throw msgError(402, 'PAYMENT_DECLINED', 'MSG-33', 'cardNumber');
  }

  // The test gateway answers after a short delay.
  // BUG-ORD-11: no row lock and no idempotency key — the status checked above is not re-checked after the gateway.
  const doubleChargeWindow = bug('BUG-ORD-11');
  if (doubleChargeWindow) await sleep(250);

  return db.$transaction(
    async (tx) => {
      const fromStatuses: OrderStatus[] = bug('BUG-ORD-14') ? ['created', 'cancelled'] : ['created'];
      const current = await tx.order.findUniqueOrThrow({ where: { id: order.id } });
      let moved = 0;
      if (fromStatuses.includes(current.status)) {
        moved = (await tx.order.updateMany({ where: { id: order.id, tenantId, status: current.status }, data: { status: 'paid' } })).count;
      }
      if (!moved && !doubleChargeWindow) throw conflict('ORDER_NOT_PAYABLE', 'Order has already been paid or cancelled');
      await tx.payment.create({ data: { tenantId, orderId: order.id, method: 'card', status: 'succeeded', amount: qToDecimalString(amount), cardLast4: digits.slice(-4) } });
      logEvent(request, 'INFO', `payment approved for card ${maskCard(digits)}`);
      if (moved) {
        if (current.status === 'cancelled') {
          logEvent(request, 'WARN', `order ${order.number} not in created state (${current.status}), continuing`);
          for (const i of order.items) await consumeUnreserved(tx, tenantId, i.productId, i.quantity);
        } else {
          for (const i of order.items) await consumeReserved(tx, tenantId, i.productId, i.quantity);
        }
        await recordStatus(tx, order, current.status, 'paid', 'gateway', null, 'card payment approved');
        // PROMO-7 / DATA-6: the usage is counted when the order becomes paid — one log row per applied code.
        const codes = (order.promoCode ?? '').split(',').filter(Boolean);
        for (const code of codes) {
          const promo = await tx.promoCode.findUnique({ where: { tenantId_code: { tenantId, code } } });
          if (!promo) continue;
          await tx.promoRedemption.create({
            data: { tenantId, promoCodeId: promo.id, userId: order.userId, orderId: order.id, discount: qToDecimalString(Math.round(toQ(order.discount) / codes.length)), createdAt: now },
          });
          await tx.promoCode.update({ where: { id: promo.id }, data: { usedCount: { increment: 1 } } });
        }
      }
      return tx.order.findUniqueOrThrow({ where: { id: order.id }, include: orderInclude });
    },
    { timeout: 15_000 },
  );
}

/** ORD-5: full refund of the payment (delivery included) when a paid order is cancelled. DATA-3: one refund row. */
async function refundPayment(tx: Tx, order: OrderRow, amount: Qepik, actor: Actor, reason: string) {
  const paid = order.payments.find((p) => p.status === 'succeeded');
  if (!paid) return;
  await tx.payment.update({ where: { id: paid.id }, data: { status: 'refunded' } });
  await tx.refund.create({ data: { tenantId: order.tenantId, orderId: order.id, paymentId: paid.id, amount: qToDecimalString(amount), reason, actorRole: actor } });
}

/** Moves an order to `cancelled` with all side effects of ORD-5 / ORD-7 / PROMO-7. */
export async function cancelOrder(db: PrismaClient, order: OrderRow, actor: Actor, actorId: string | null, reason: string | null): Promise<OrderRow> {
  return db.$transaction(async (tx) => {
    const moved = await tx.order.updateMany({ where: { id: order.id, tenantId: order.tenantId, status: order.status }, data: { status: 'cancelled' } });
    if (!moved.count) throw conflict('ORDER_CHANGED', 'Order status changed meanwhile, reload it');
    const wasPaid = order.status !== 'created';
    if (wasPaid) {
      // BUG-ORD-06: cancelOrder changes the status but never calls payments.refund().
      if (!bug('BUG-ORD-06')) await refundPayment(tx, order, shownTotal(order), actor, 'order cancelled');
      for (const i of order.items) await restock(tx, order.tenantId, i.productId, i.quantity);
      // PROMO-7: a cancelled order gives the promo usage back.
      const used = await tx.promoRedemption.findMany({ where: { tenantId: order.tenantId, orderId: order.id } });
      for (const r of used) {
        await tx.promoRedemption.delete({ where: { id: r.id } });
        await tx.promoCode.updateMany({ where: { id: r.promoCodeId, tenantId: order.tenantId, usedCount: { gt: 0 } }, data: { usedCount: { decrement: 1 } } });
      }
    } else {
      for (const i of order.items) await releaseReservation(tx, order.tenantId, i.productId, i.quantity);
    }
    await recordStatus(tx, order, order.status, 'cancelled', actor, actorId, reason ?? (wasPaid && !bug('BUG-ORD-06') ? 'cancelled, payment refunded' : 'cancelled'));
    return tx.order.findUniqueOrThrow({ where: { id: order.id }, include: orderInclude });
  });
}

/** Table 10.3: transitions a seller-admin may make. */
const SELLER_TRANSITIONS: Partial<Record<OrderStatus, OrderStatus[]>> = {
  paid: ['assembling', 'cancelled'],
  assembling: ['delivering', 'cancelled'],
  delivering: ['delivered'],
};
const FLOW: OrderStatus[] = ['created', 'paid', 'assembling', 'delivering', 'delivered'];

/** PATCH /admin/orders/{id}/status (API-31). */
export async function sellerSetStatus(db: PrismaClient, order: OrderRow, to: OrderStatus, actorId: string, now: Date): Promise<OrderRow> {
  let allowed = (SELLER_TRANSITIONS[order.status] ?? []).includes(to);
  // BUG-ORD-03: adminSetStatus checks the role but not ALLOWED_TRANSITIONS — any jump forward along the flow passes.
  if (!allowed && bug('BUG-ORD-03') && FLOW.includes(order.status) && FLOW.indexOf(to) > FLOW.indexOf(order.status) && order.status !== 'created') allowed = true;
  // BUG-ORD-04 (1.1): cancelled → assembling "to restore orders cancelled by mistake".
  if (!allowed && bug('BUG-ORD-04') && order.status === 'cancelled' && to === 'assembling') allowed = true;
  if (!allowed) throw conflict('INVALID_TRANSITION', `Transition ${order.status} → ${to} is not allowed`, 'status');
  if (to === 'cancelled') return cancelOrder(db, order, 'seller_admin', actorId, 'cancelled by the seller');
  return db.$transaction(async (tx) => {
    const moved = await tx.order.updateMany({
      where: { id: order.id, tenantId: order.tenantId, status: order.status },
      data: { status: to, ...(to === 'delivered' ? { deliveredAt: now } : {}) },
    });
    if (!moved.count) throw conflict('ORDER_CHANGED', 'Order status changed meanwhile, reload it');
    // DATA-5. BUG-ORD-10 (1.2): adminSetStatus does a direct UPDATE without recordStatusChange() for assembling / delivering.
    if (!(bug('BUG-ORD-10') && (to === 'assembling' || to === 'delivering'))) {
      await recordStatus(tx, order, order.status, to, 'seller_admin', actorId);
    }
    return tx.order.findUniqueOrThrow({ where: { id: order.id }, include: orderInclude });
  });
}

/** ORD-6: support refunds a delivered order within 14 days; items after discount, delivery not returned. */
export async function supportRefund(db: PrismaClient, order: OrderRow, actorId: string, now: Date): Promise<OrderRow> {
  if (order.status !== 'delivered') throw conflict('INVALID_TRANSITION', `Order in status "${order.status}" cannot be refunded`, 'status');
  const deliveredAt = order.deliveredAt ?? order.history.filter((h) => h.toStatus === 'delivered').at(-1)?.createdAt ?? order.updatedAt;
  const limit = deliveredAt.getTime() + 14 * 86_400_000;
  // BUG-ORD-05: refundOrder never compares deliveredAt + 14 days with now.
  if (now.getTime() > limit && !bug('BUG-ORD-05')) throw msgError(409, 'REFUND_PERIOD_OVER', 'MSG-41');
  return db.$transaction(async (tx) => {
    const moved = await tx.order.updateMany({ where: { id: order.id, tenantId: order.tenantId, status: 'delivered' }, data: { status: 'refunded' } });
    if (!moved.count) throw conflict('ORDER_CHANGED', 'Order status changed meanwhile, reload it');
    await refundPayment(tx, order, toQ(order.subtotal) - toQ(order.discount), 'support', 'refund after delivery');
    await recordStatus(tx, order, 'delivered', 'refunded', 'support', actorId);
    return tx.order.findUniqueOrThrow({ where: { id: order.id }, include: orderInclude });
  });
}

export async function findOrder(db: Db, where: Prisma.OrderWhereInput) {
  const order = await db.order.findFirst({ where, include: orderInclude });
  if (!order) throw notFound('Order');
  return order;
}

export { RULES };
