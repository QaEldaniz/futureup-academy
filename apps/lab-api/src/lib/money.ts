/**
 * Money is computed in qəpik (1 AZN = 100 qəpik) as integers and stored as Decimal(10,2).
 * Never add floats: 0.1 + 0.2 bugs must only exist where the catalog says so.
 */
export type Qepik = number;

/** Prisma Decimal | number | string → qəpik. */
export function toQ(v: { toString(): string } | number | string | null | undefined): Qepik {
  if (v === null || v === undefined) return 0;
  const s = typeof v === 'number' ? v.toFixed(2) : v.toString();
  const [int, frac = ''] = s.split('.');
  const sign = int.startsWith('-') ? -1 : 1;
  const whole = Math.abs(parseInt(int, 10) || 0);
  const cents = parseInt((frac + '00').slice(0, 2), 10) || 0;
  return sign * (whole * 100 + cents);
}

/** qəpik → API amount: a string with exactly 2 decimals, "24.90" (SRS API-6). */
export function fromQ(q: Qepik): string {
  return qToDecimalString(q);
}

/** qəpik → "12.50" for Decimal columns. */
export function qToDecimalString(q: Qepik): string {
  const sign = q < 0 ? '-' : '';
  const a = Math.abs(Math.round(q));
  return `${sign}${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`;
}

/** percent of an amount, half-up rounding to the qəpik (GEN-3: 2.325 → 2.33). */
export function percentOf(q: Qepik, percent: number): Qepik {
  return Math.round((q * percent) / 100);
}
