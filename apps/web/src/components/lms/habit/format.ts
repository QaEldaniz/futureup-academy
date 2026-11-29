import type { LmsLocale } from '@/lib/lms-translations';

type T = (key: string, params?: Record<string, string | number>) => string;

/** "12 дней" / "12 days" / "12 gün" (CLDR plural rules of the UI language). */
export function dayCount(t: T, locale: LmsLocale, n: number): string {
  let rule = 'other';
  try {
    rule = new Intl.PluralRules(locale).select(n);
  } catch { /* old browser: "other" */ }
  const key = `habDayUnit_${rule}`;
  const unit = t(key) === key ? t('habDayUnit_other') : t(key);
  return `${n} ${unit}`;
}

// Own short names: browsers without Azerbaijani locale data would fall back to English.
const MONTHS: Record<LmsLocale, string[]> = {
  az: ['yan', 'fev', 'mar', 'apr', 'may', 'iyn', 'iyl', 'avq', 'sen', 'okt', 'noy', 'dek'],
  ru: ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'],
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
};
const WEEKDAYS: Record<LmsLocale, string[]> = {
  az: ['B.', 'B.e', 'Ç.a', 'Ç.', 'C.a', 'C.', 'Ş.'],
  ru: ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'],
  en: ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'],
};
const utc = (day: string) => new Date(`${day}T12:00:00Z`);

/** "5 dek" / "5 дек" / "5 Dec" for a YYYY-MM-DD day (calendar date, no timezone shift). */
export function shortDate(locale: LmsLocale, day: string): string {
  const d = utc(day);
  if (Number.isNaN(d.getTime())) return day;
  return `${d.getUTCDate()} ${(MONTHS[locale] || MONTHS.en)[d.getUTCMonth()]}`;
}

/** Short weekday ("B.e", "Пн", "Mo") for a YYYY-MM-DD day. */
export function weekdayShort(locale: LmsLocale, day: string): string {
  const d = utc(day);
  if (Number.isNaN(d.getTime())) return day.slice(8);
  return (WEEKDAYS[locale] || WEEKDAYS.en)[d.getUTCDay()];
}

export const hourLabel = (h: number) => `${String(h).padStart(2, '0')}:00`;
