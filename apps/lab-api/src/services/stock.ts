import { bug } from '@futureup/lab-bugs';
import type { Prisma } from '../db.js';
import { sleep } from '../lib/time.js';

type Tx = Prisma.TransactionClient;

/**
 * ORD-7 stock moves. `available = quantity − reserved` never goes negative (DATA-2): every decrement is a
 * conditional UPDATE, so two concurrent checkouts cannot both take the last unit.
 */
export async function reserveStock(tx: Tx, tenantId: string, productId: string, qty: number): Promise<boolean> {
  if (bug('BUG-ORD-12')) {
    // BUG-ORD-12: SELECT available, then an unconditional UPDATE with no lock — a parallel checkout passes the same check.
    const rows = await tx.$queryRaw<Array<{ available: number }>>`
      SELECT quantity - reserved AS available FROM stock WHERE "tenantId" = ${tenantId} AND "productId" = ${productId}`;
    if (!rows.length || Number(rows[0].available) < qty) return false;
    await sleep(250);
    await tx.$executeRaw`UPDATE stock SET reserved = reserved + ${qty} WHERE "tenantId" = ${tenantId} AND "productId" = ${productId}`;
    return true;
  }
  const n = await tx.$executeRaw`
    UPDATE stock SET reserved = reserved + ${qty}
    WHERE "tenantId" = ${tenantId} AND "productId" = ${productId} AND quantity - reserved >= ${qty}`;
  return n > 0;
}

/** created → cancelled: the reservation is released. */
export async function releaseReservation(tx: Tx, tenantId: string, productId: string, qty: number) {
  await tx.$executeRaw`UPDATE stock SET reserved = GREATEST(reserved - ${qty}, 0) WHERE "tenantId" = ${tenantId} AND "productId" = ${productId}`;
}

/** created → paid: the stock goes down by the ordered quantity and the reservation is released. */
export async function consumeReserved(tx: Tx, tenantId: string, productId: string, qty: number) {
  await tx.$executeRaw`
    UPDATE stock SET quantity = quantity - ${qty}, reserved = GREATEST(reserved - ${qty}, 0)
    WHERE "tenantId" = ${tenantId} AND "productId" = ${productId}`;
}

/** A unit leaves the shelf without a reservation (only reachable through BUG-ORD-14). */
export async function consumeUnreserved(tx: Tx, tenantId: string, productId: string, qty: number) {
  await tx.$executeRaw`UPDATE stock SET quantity = quantity - ${qty} WHERE "tenantId" = ${tenantId} AND "productId" = ${productId}`;
}

/** Cancelled after payment: the goods return to the shelf. */
export async function restock(tx: Tx, tenantId: string, productId: string, qty: number) {
  await tx.$executeRaw`UPDATE stock SET quantity = quantity + ${qty} WHERE "tenantId" = ${tenantId} AND "productId" = ${productId}`;
}
