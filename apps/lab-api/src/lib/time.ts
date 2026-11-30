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
  return ageOn(birth, bakuDate(now));
}

/** Full years on a calendar day (YYYY-MM-DD). `birthdayCounts` = false: the birthday itself does not add the year yet. */
export function ageOn(birth: string, today: string, birthdayCounts = true): number {
  const [by, bm, bd] = birth.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  let age = ty - by;
  if (tm < bm || (tm === bm && (birthdayCounts ? td < bd : td <= bd))) age--;
  return age;
}

/** API-6: ISO 8601 with the Baku offset — 2026-12-01T09:00:00+04:00. */
export function isoBaku(d: Date | null | undefined): string | null {
  if (!d) return null;
  const local = new Date(d.getTime() + BAKU_OFFSET_MIN * 60_000);
  return `${local.toISOString().slice(0, 19)}+04:00`;
}

/** Wall-clock pause (simulated gateway / slow storage in race-condition bug hooks). */
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
