import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { getLocales } from 'expo-localization';
import {
  DEFAULT_LOCALE, isLocale, lmsTranslations, localizedField, mobileTranslations, translate,
  type LmsLocale,
} from '@shared/types/i18n';
import { kv } from './kv';

export type Locale = LmsLocale;
const KEY = 'settings.locale';
const DICTS = [mobileTranslations, lmsTranslations];

/** Language of the phone if it is az / ru / en, otherwise Azerbaijani. */
export function deviceLocale(): Locale {
  try {
    for (const l of getLocales()) {
      if (isLocale(l.languageCode)) return l.languageCode;
    }
  } catch {
    /* no native module (tests) */
  }
  return DEFAULT_LOCALE;
}

/** Current locale outside React (API Accept-Language header): saved choice, else the phone's. */
export function getCurrentLocale(): Locale {
  const v = kv().get(KEY);
  return isLocale(v) ? v : deviceLocale();
}

export type TFn = (key: string, params?: Record<string, string | number>) => string;

interface I18nCtx {
  locale: Locale;
  /** null = follow the phone */
  choice: Locale | null;
  setLocale: (l: Locale | null) => void;
  t: TFn;
  tField: (item: object | null | undefined, field: string) => string;
  dateLocale: string;
}

function makeT(locale: Locale): TFn {
  return (key, params) => translate(DICTS, locale, key, params);
}

const Ctx = createContext<I18nCtx>({
  locale: DEFAULT_LOCALE,
  choice: null,
  setLocale: () => {},
  t: makeT(DEFAULT_LOCALE),
  tField: (item, field) => localizedField(item as Record<string, unknown>, field, DEFAULT_LOCALE),
  dateLocale: 'az-AZ',
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [choice, setChoice] = useState<Locale | null>(() => {
    const v = kv().get(KEY);
    return isLocale(v) ? v : null;
  });
  const locale = choice ?? deviceLocale();

  const setLocale = useCallback((l: Locale | null) => {
    setChoice(l);
    if (l) kv().set(KEY, l);
    else kv().remove(KEY);
  }, []);

  const value = useMemo<I18nCtx>(() => ({
    locale,
    choice,
    setLocale,
    t: makeT(locale),
    tField: (item, field) => localizedField(item as Record<string, unknown>, field, locale),
    dateLocale: locale === 'ru' ? 'ru-RU' : locale === 'en' ? 'en-GB' : 'az-Latn-AZ',
  }), [locale, choice, setLocale]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n() {
  return useContext(Ctx);
}

export function formatDate(iso: string | null | undefined, dateLocale: string, withTime = false): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  try {
    return d.toLocaleDateString(dateLocale, withTime
      ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
      : { day: 'numeric', month: 'short', year: 'numeric' });
  } catch {
    return d.toISOString().slice(0, withTime ? 16 : 10).replace('T', ' ');
  }
}
