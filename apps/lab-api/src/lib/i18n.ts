export type Lang = 'az' | 'ru' | 'en';

export function langOf(query: unknown, acceptLanguage?: string): Lang {
  const q = (query as { lang?: string } | undefined)?.lang;
  if (q === 'az' || q === 'ru' || q === 'en') return q;
  const al = (acceptLanguage ?? '').toLowerCase();
  if (al.startsWith('ru')) return 'ru';
  if (al.startsWith('en')) return 'en';
  return 'az';
}

/** Picks nameAz / nameRu / nameEn (or descriptionAz …) for the language. */
export function pick<T extends Record<string, unknown>>(row: T, base: string, lang: Lang): string {
  const key = `${base}${lang[0].toUpperCase()}${lang[1]}`;
  return String(row[key] ?? row[`${base}Az`] ?? '');
}
