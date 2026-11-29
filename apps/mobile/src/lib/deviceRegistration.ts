/**
 * When to (re-)register the push device with POST /api/devices (contract v1.2):
 * - after every login: devices are bound to the session family, so a new session needs its own
 *   registration (the previous one was deleted with the old session);
 * - when the app language changes: push texts are sent in the device `locale`;
 * - at launch, and whenever the Expo push token changed.
 * Repeated calls with the same session, token and locale do nothing. Pure logic with injected
 * dependencies (unit-tested); push.ts wires it to expo-notifications and the API.
 */
export type Platform = 'ios' | 'android';

export interface DeviceBody {
  token: string;
  platform: Platform;
  appVersion: string;
  locale: string;
}

export interface RegistrarDeps {
  /** The Expo push token, or null without permission / on a simulator / without a project id. */
  getPushToken(): Promise<string | null>;
  register(body: DeviceBody): Promise<unknown>;
  platform: Platform;
  appVersion: string;
}

export function createDeviceRegistrar(deps: RegistrarDeps) {
  let session = 0;
  let last: { token: string; locale: string; session: number } | null = null;
  let running: Promise<boolean> | null = null;

  async function doSync(locale: string): Promise<boolean> {
    let token: string | null;
    try {
      token = await deps.getPushToken();
    } catch {
      return false;
    }
    if (!token) return false;
    if (last && last.token === token && last.locale === locale && last.session === session) return false;
    const at = session;
    try {
      await deps.register({ token, platform: deps.platform, appVersion: deps.appVersion, locale });
    } catch {
      return false; // offline / server error: tried again on the next sync
    }
    last = { token, locale, session: at };
    return true;
  }

  return {
    /** A new login happened: the next sync registers again even with the same token and locale. */
    startSession() {
      session += 1;
    },
    /** Signed out: forget what was registered. */
    reset() {
      session += 1;
      last = null;
    },
    /**
     * Registers the device if the session, token or locale changed since the last successful
     * registration. Resolves true when a request was sent and accepted. Calls are serialized.
     */
    sync(locale: string): Promise<boolean> {
      const prev = running ?? Promise.resolve(false);
      const next = prev.then(() => doSync(locale), () => doSync(locale));
      running = next;
      next.finally(() => { if (running === next) running = null; }).catch(() => {});
      return next;
    },
  };
}

export type DeviceRegistrar = ReturnType<typeof createDeviceRegistrar>;
