import { createDeviceRegistrar, type DeviceBody } from './deviceRegistration';

function setup(token: string | null = 'ExponentPushToken[abc]') {
  const calls: DeviceBody[] = [];
  const state = { token, fail: false };
  const r = createDeviceRegistrar({
    getPushToken: async () => state.token,
    register: async (b) => {
      if (state.fail) throw new Error('offline');
      calls.push(b);
    },
    platform: 'ios',
    appVersion: '1.0.0',
  });
  return { r, calls, state };
}

describe('device registration (POST /api/devices)', () => {
  it('registers at launch with the app language', async () => {
    const { r, calls } = setup();
    expect(await r.sync('ru')).toBe(true);
    expect(calls).toEqual([{ token: 'ExponentPushToken[abc]', platform: 'ios', appVersion: '1.0.0', locale: 'ru' }]);
  });

  it('does not repeat itself when nothing changed', async () => {
    const { r, calls } = setup();
    await r.sync('az');
    expect(await r.sync('az')).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it('re-registers with the new locale when the user switches the app language', async () => {
    const { r, calls } = setup();
    await r.sync('az');
    await r.sync('en');
    expect(calls.map((c) => c.locale)).toEqual(['az', 'en']);
  });

  it('re-registers after every login even with the same token and locale (devices belong to the session)', async () => {
    const { r, calls } = setup();
    await r.sync('az');
    r.reset(); // sign out
    r.startSession(); // sign in again
    await r.sync('az');
    r.startSession(); // another login without an explicit logout (e.g. session expired)
    await r.sync('az');
    expect(calls).toHaveLength(3);
  });

  it('re-registers when the Expo token changed', async () => {
    const { r, calls, state } = setup();
    await r.sync('az');
    state.token = 'ExponentPushToken[new]';
    await r.sync('az');
    expect(calls.map((c) => c.token)).toEqual(['ExponentPushToken[abc]', 'ExponentPushToken[new]']);
  });

  it('does nothing without a push token (no permission / simulator)', async () => {
    const { r, calls } = setup(null);
    expect(await r.sync('az')).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('a failed request is retried on the next sync', async () => {
    const { r, calls, state } = setup();
    state.fail = true;
    expect(await r.sync('ru')).toBe(false);
    state.fail = false;
    expect(await r.sync('ru')).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('serializes concurrent syncs (one request for the same state)', async () => {
    const { r, calls } = setup();
    await Promise.all([r.sync('az'), r.sync('az'), r.sync('az')]);
    expect(calls).toHaveLength(1);
  });
});
