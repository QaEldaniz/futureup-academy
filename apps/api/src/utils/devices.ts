import type { PrismaClient } from '@prisma/client';

/** Push-token devices of the mobile app (model DeviceToken). */

export const DEVICE_PLATFORMS = ['ios', 'android'] as const;
export const PUSH_LOCALES = ['az', 'ru', 'en'] as const;
export type PushLocale = typeof PUSH_LOCALES[number];
/** Devices kept per user; the least recently seen are dropped beyond this. */
export const MAX_DEVICES_PER_USER = 10;

/** Same shape check as Expo.isExpoPushToken: ExponentPushToken[...] / ExpoPushToken[...]. */
export function isExpoPushToken(v: unknown): v is string {
  return typeof v === 'string' && v.length <= 200 && /^Expo(nent)?PushToken\[[^\]\s]+\]$/.test(v);
}

/** "ru-RU" / "RU" → "ru"; anything else → null. */
export function normalizeLocale(v: unknown): PushLocale | null {
  if (typeof v !== 'string') return null;
  const base = v.trim().toLowerCase().split(/[-_]/)[0];
  return (PUSH_LOCALES as readonly string[]).includes(base) ? (base as PushLocale) : null;
}

/** Removes every device of a user (logout everywhere, account deletion). */
export async function removeUserDevices(prisma: PrismaClient, userId: string, userType: string) {
  const { count } = await prisma.deviceToken.deleteMany({ where: { userId, userType } });
  return count;
}

/** Removes one device token when it belongs to the user. */
export async function removeDevice(prisma: PrismaClient, token: string, userId: string, userType: string) {
  const { count } = await prisma.deviceToken.deleteMany({ where: { token, userId, userType } });
  return count;
}
