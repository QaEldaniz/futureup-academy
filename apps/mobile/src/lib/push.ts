/**
 * Push notifications (Expo Push Service -> APNs / FCM).
 *
 * - Permission is asked at a meaningful moment: after the student's first completed lesson
 *   (maybeAskPushPermission), never at launch.
 * - Once granted, the Expo push token is registered with POST /api/devices on every launch
 *   (upsert). Without the endpoint (404) or without an EAS project id this silently does nothing.
 * - Tapping a notification opens the screen for its `link` (web path, see deeplinks.ts).
 */
import { Platform } from 'react-native';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { APP_VERSION, EAS_PROJECT_ID } from '@/config';
import { endpoints } from './api';
import { getCurrentLocale } from './i18n';
import { kv } from './kv';

const ASKED_KEY = 'push.asked';
const TOKEN_KEY = 'push.token';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: true,
  }),
});

async function ensureAndroidChannel() {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'FutureUp',
      importance: AndroidImportance.DEFAULT,
    });
  }
}

/** Registers the device token with the API when permission is already granted. */
export async function registerPushToken(): Promise<string | null> {
  try {
    if (!Device.isDevice || !EAS_PROJECT_ID) return null;
    const perm = await Notifications.getPermissionsAsync();
    if (perm.status !== 'granted') return null;
    await ensureAndroidChannel();
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: EAS_PROJECT_ID });
    kv().set(TOKEN_KEY, token);
    await endpoints.registerDevice({
      token,
      platform: Platform.OS === 'ios' ? 'ios' : 'android',
      appVersion: APP_VERSION,
      locale: getCurrentLocale(),
    });
    return token;
  } catch {
    return null;
  }
}

export function shouldAskPush(): boolean {
  return kv().get(ASKED_KEY) !== '1';
}

/**
 * After the first completed lesson: `explain` shows our own explanation first (an Alert) and
 * resolves true if the student wants notifications; then the system dialog is shown once.
 */
export async function maybeAskPushPermission(explain: () => Promise<boolean>): Promise<void> {
  if (!shouldAskPush()) return;
  kv().set(ASKED_KEY, '1');
  try {
    const current = await Notifications.getPermissionsAsync();
    if (current.status === 'granted') { await registerPushToken(); return; }
    if (!current.canAskAgain) return;
    if (!(await explain())) return;
    const res = await Notifications.requestPermissionsAsync();
    if (res.status === 'granted') await registerPushToken();
  } catch {
    /* simulator / no native module */
  }
}

export function getStoredPushToken() {
  return kv().get(TOKEN_KEY);
}

/** Link of a tapped notification (data.link per the contract). */
export function linkFromResponse(r: Notifications.NotificationResponse | null | undefined): string | null {
  const data = r?.notification?.request?.content?.data as { link?: unknown } | undefined;
  return typeof data?.link === 'string' ? data.link : null;
}
