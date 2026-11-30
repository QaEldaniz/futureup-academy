/** Asia/Baku is UTC+4 all year (no DST since 2016). */
export const BAKU_OFFSET_MIN = 4 * 60;

/** Date in Baku as YYYY-MM-DD. */
export function bakuDate(d: Date): string {
  return new Date(d.getTime() + BAKU_OFFSET_MIN * 60_000).toISOString().slice(0, 10);
}

/** Minutes since Baku midnight. */
export function bakuMinutes(d: Date): number {
  const local = new Date(d.getTime() + BAKU_OFFSET_MIN * 60_000);
  return local.getUTCHours() * 60 + local.getUTCMinutes();
}

/** UTC instant of a Baku wall-clock time: ("2026-12-01", "12:00") → Date. */
export function bakuInstant(date: string, hhmm: string): Date {
  return new Date(`${date}T${hhmm}:00+04:00`);
}

export function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * 86_400_000);
}

/** Full years between a birth date (YYYY-MM-DD) and "today" in Baku (ACC: age is counted by Baku date). */
export function ageInBaku(birth: string, now: Date): number {
  const [by, bm, bd] = birth.split('-').map(Number);
  const [ty, tm, td] = bakuDate(now).split('-').map(Number);
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age--;
  return age;
}
