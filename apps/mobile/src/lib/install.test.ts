import type { TokenStorage, Tokens } from './api/client';
import { INSTALL_KEY, isFreshInstall, withReinstallWipe } from './install';
import { memoryKV } from './kv';

/** Keychain stand-in: survives "reinstalls" (a new app storage). */
function keychain(initial: Tokens | null): TokenStorage & { value: Tokens | null } {
  const k = {
    value: initial,
    load: async () => k.value,
    save: async (t: Tokens | null) => { k.value = t; },
  };
  return k;
}

describe('reinstall: tokens left in the iOS Keychain', () => {
  const old: Tokens = { accessToken: 'old-access', refreshToken: 'old-refresh' };

  it('a reinstalled app (empty app storage) starts signed out', async () => {
    const kc = keychain(old);
    const store = memoryKV(); // app storage is wiped on uninstall
    const tokens = withReinstallWipe(kc, store);
    expect(await tokens.load()).toBeNull();
    expect(kc.value).toBeNull();
    expect(store.get(INSTALL_KEY)).toBeTruthy();
  });

  it('later launches of the same install keep the session', async () => {
    const kc = keychain(null);
    const store = memoryKV();
    const first = withReinstallWipe(kc, store);
    await first.load();
    await first.save({ accessToken: 'a', refreshToken: 'r' }); // the student signs in
    const nextLaunch = withReinstallWipe(kc, store);
    expect(await nextLaunch.load()).toEqual({ accessToken: 'a', refreshToken: 'r' });
  });

  it('an update from a build without the flag keeps the session (app data present)', async () => {
    const kc = keychain(old);
    const store = memoryKV();
    store.set('settings.locale', 'ru');
    store.set('user.profile', '{"id":"s1"}');
    expect(await withReinstallWipe(kc, store).load()).toEqual(old);
    expect(store.get(INSTALL_KEY)).toBeTruthy();
  });

  it('a save right after start is not undone by the pending wipe', async () => {
    const kc = keychain(old);
    const tokens = withReinstallWipe(kc, memoryKV());
    await tokens.save({ accessToken: 'new', refreshToken: 'n' });
    expect(kc.value).toEqual({ accessToken: 'new', refreshToken: 'n' });
  });

  it('isFreshInstall is true only once', () => {
    const store = memoryKV();
    expect(isFreshInstall(store)).toBe(true);
    expect(isFreshInstall(store)).toBe(false);
  });
});
