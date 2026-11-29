/**
 * First launch after an install. The app's own storage (expo-sqlite kv) is deleted with the app,
 * but on iOS the Keychain is not: tokens of a previous install survive a reinstall. On the first
 * launch of an install (no install flag in app storage) the stored tokens are cleared, so a
 * reinstalled app starts signed out. Pure logic with injected storage, unit-tested.
 */
import type { TokenStorage, Tokens } from './api/client';
import type { KV } from './kv';

/** Not under a USER_DATA_PREFIXES prefix: survives sign-out, disappears only with the app. */
export const INSTALL_KEY = 'app.installed';

/**
 * true on the first launch after installing (and remembers the install). An update from a build
 * that did not set the flag yet still has its app data (settings, cached profile...), so it is
 * not treated as a fresh install and the student stays signed in.
 */
export function isFreshInstall(store: KV, now = new Date()): boolean {
  if (store.get(INSTALL_KEY)) return false;
  const fresh = store.keys().length === 0;
  store.set(INSTALL_KEY, now.toISOString());
  return fresh;
}

/** Token storage that, on a fresh install, wipes whatever a previous install left in the Keychain. */
export function withReinstallWipe(inner: TokenStorage, store: KV): TokenStorage {
  let wipe: Promise<void> | null = isFreshInstall(store) ? inner.save(null).catch(() => {}) : null;
  const ready = async () => {
    if (wipe) {
      await wipe;
      wipe = null;
    }
  };
  return {
    async load(): Promise<Tokens | null> {
      await ready();
      return inner.load();
    },
    async save(tokens: Tokens | null) {
      await ready();
      return inner.save(tokens);
    },
  };
}
