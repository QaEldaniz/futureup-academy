/**
 * Storefront switches. GET /api/lab/tenant returns `features: { <opaque key>: boolean }` — the same keys for every
 * tenant, only the values differ; bug ids and titles never reach the browser. The mapping key → behaviour lives
 * here and must match apps/lab-api/src/lib/ui-features.ts (UI_FEATURE_KEYS).
 *
 * Pure functions only (no React, no path aliases): they are unit-tested from apps/lab-api/test/ui-features.test.ts.
 */
export type Features = Record<string, boolean> | null | undefined;

const on = (f: Features, key: string) => !!f && f[key] === true;

/** Register button label (GEN-8: every text in the language of the interface). */
export function registerSubmitLabel(locale: 'az' | 'ru' | 'en', f: Features, dict: Record<'az' | 'ru' | 'en', string>): string {
  // f3a: the az locale misses the key and falls back to ru.
  if (locale === 'az' && on(f, 'f3a')) return dict.ru;
  return dict[locale];
}

/** CAT-2: product title in a catalog card — at most 2 lines with an ellipsis. f7c: the clamp is dropped below 375 px. */
export function productTitleClass(f: Features): string {
  return on(f, 'f7c') ? 'fm-title-noclamp' : 'line-clamp-2';
}

/** GEN-2 everywhere: "64,99 ₼". f2d: the product page formats with Intl en-US + currency code ("64.99 AZN"). */
export function productPagePrice(value: string | number, f: Features, formatMoney: (v: string | number) => string): string {
  if (on(f, 'f2d')) {
    const n = Number(value);
    return `${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} AZN`;
  }
  return formatMoney(value);
}

/**
 * CART-5: after «+» / «−» the whole cart (line, subtotal, discount, total) comes from the server response.
 * f9b: only the changed line is taken from the response, the summary block keeps the previous numbers until reload.
 */
export function mergeCartAfterQuantityChange<C extends { items: unknown[] }>(previous: C, response: C, f: Features): C {
  if (on(f, 'f9b')) return { ...previous, items: response.items };
  return response;
}

/** GEN-5 (360 px): the promo block of the cart. f4e: a fixed min-width pushes the checkout button off-screen. */
export function promoBlockStyle(f: Features): { minWidth?: string } {
  return on(f, 'f4e') ? { minWidth: '400px' } : {};
}
