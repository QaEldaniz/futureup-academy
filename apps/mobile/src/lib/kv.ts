/**
 * Small synchronous key-value store for non-secret local state: drafts, the quiz answer buffer,
 * settings (theme, language, biometric unlock), cached app config.
 * Backed by expo-sqlite's kv-store (works in dev builds and Expo Go). Tokens never go here —
 * they live in SecureStore (lib/secureTokens.ts).
 */
export interface KV {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
  keys(): string[];
}

export function memoryKV(): KV {
  const m = new Map<string, string>();
  return {
    get: (k) => (m.has(k) ? m.get(k)! : null),
    set: (k, v) => { m.set(k, v); },
    remove: (k) => { m.delete(k); },
    keys: () => [...m.keys()],
  };
}

function sqliteKV(): KV {
  // Lazy require: keeps this module importable in Jest without the native module
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Storage } = require('expo-sqlite/kv-store') as typeof import('expo-sqlite/kv-store');
  return {
    get: (k) => Storage.getItemSync(k),
    set: (k, v) => Storage.setItemSync(k, v),
    remove: (k) => { Storage.removeItemSync(k); },
    keys: () => Storage.getAllKeysSync(),
  };
}

let instance: KV | null = null;

export function kv(): KV {
  if (!instance) {
    try {
      instance = process.env.NODE_ENV === 'test' ? memoryKV() : sqliteKV();
    } catch {
      instance = memoryKV();
    }
  }
  return instance;
}

/** For tests. */
export function setKV(store: KV) {
  instance = store;
}

export function getJSON<T>(key: string, fallback: T, store: KV = kv()): T {
  const raw = store.get(key);
  if (raw == null) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}

export function setJSON(key: string, value: unknown, store: KV = kv()) {
  store.set(key, JSON.stringify(value));
}

/** Keys that hold the user's data (removed on logout). Settings (theme, language) survive. */
export const USER_DATA_PREFIXES = ['draft.', 'quiz.', 'user.', 'push.', 'habit.', 'widget.'];

export function clearUserData(store: KV = kv()) {
  for (const k of store.keys()) {
    if (USER_DATA_PREFIXES.some((p) => k.startsWith(p))) store.remove(k);
  }
}
