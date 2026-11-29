/**
 * Shared LMS i18n: the web LMS dictionary (lms.ts) + mobile-only texts (mobile.ts).
 * Pure TypeScript, no React: used by apps/web (via lib/lms-translations.ts) and apps/mobile.
 */
import lms, { type LmsLocale } from './lms';
import mobile from './mobile';

export type { LmsLocale };
export type Dictionary = Record<string, Record<LmsLocale, string>>;

export const LOCALES: readonly LmsLocale[] = ['az', 'ru', 'en'] as const;
export const DEFAULT_LOCALE: LmsLocale = 'az';

export { lms as lmsTranslations, mobile as mobileTranslations };

export function isLocale(v: unknown): v is LmsLocale {
  return v === 'az' || v === 'ru' || v === 'en';
}

/** Looks the key up in the dictionaries in order; falls back to English, then to the key itself. */
export function translate(
  dicts: Dictionary[],
  locale: LmsLocale,
  key: string,
  params?: Record<string, string | number>,
): string {
  let entry: Record<LmsLocale, string> | undefined;
  for (const d of dicts) {
    if (d[key]) { entry = d[key]; break; }
  }
  if (!entry) return key;
  let text = entry[locale] || entry.en || key;
  if (params) {
    for (const [k, v] of Object.entries(params)) text = text.split(`{${k}}`).join(String(v));
  }
  return text;
}

/** Picks a localized DB field (titleAz / titleRu / titleEn) like the web's tField. */
export function localizedField(
  item: Record<string, unknown> | null | undefined,
  field: string,
  locale: LmsLocale,
  empty = '—',
): string {
  if (!item) return empty;
  const v = (suffix: string) => {
    const x = item[`${field}${suffix}`];
    return typeof x === 'string' && x.trim() ? x : '';
  };
  if (locale === 'ru') return v('Ru') || v('En') || v('Az') || empty;
  if (locale === 'en') return v('En') || v('Az') || v('Ru') || empty;
  return v('Az') || v('En') || v('Ru') || empty;
}
