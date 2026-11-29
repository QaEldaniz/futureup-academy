import * as SecureStore from 'expo-secure-store';
import type { TokenStorage, Tokens } from './api/client';

const ACCESS = 'fu.accessToken';
const REFRESH = 'fu.refreshToken';
const OPTS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

/** Tokens in the Keychain (iOS) / Keystore-backed storage (Android). */
export const secureTokenStorage: TokenStorage = {
  async load(): Promise<Tokens | null> {
    try {
      const accessToken = await SecureStore.getItemAsync(ACCESS, OPTS);
      if (!accessToken) return null;
      const refreshToken = await SecureStore.getItemAsync(REFRESH, OPTS);
      return { accessToken, refreshToken: refreshToken || null };
    } catch {
      return null;
    }
  },
  async save(tokens: Tokens | null) {
    if (!tokens) {
      await Promise.all([
        SecureStore.deleteItemAsync(ACCESS, OPTS).catch(() => {}),
        SecureStore.deleteItemAsync(REFRESH, OPTS).catch(() => {}),
      ]);
      return;
    }
    await SecureStore.setItemAsync(ACCESS, tokens.accessToken, OPTS);
    if (tokens.refreshToken) await SecureStore.setItemAsync(REFRESH, tokens.refreshToken, OPTS);
    else await SecureStore.deleteItemAsync(REFRESH, OPTS).catch(() => {});
  },
};
