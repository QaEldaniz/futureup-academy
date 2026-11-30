/**
 * Storefront-only bug hooks (layout, translation, client state) live in apps/lab-web. The browser must never see
 * bug ids or titles, so GET /tenant returns an opaque switch map instead: the same keys every time, only the values
 * differ. The web maps a key to its hook in apps/lab-web/src/lib/ui-features.ts (keep both lists in sync).
 */
export const UI_FEATURE_KEYS: Record<string, string> = {
  'BUG-ACC-10': 'f3a',
  'BUG-CAT-01': 'f7c',
  'BUG-CAT-06': 'f2d',
  'BUG-CART-03': 'f9b',
  'BUG-CART-13': 'f4e',
};

export function uiFeatures(activeBugs: Set<string>): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const [id, key] of Object.entries(UI_FEATURE_KEYS)) out[key] = activeBugs.has(id);
  return out;
}
