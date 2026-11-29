import { mapLinkToRoute } from '@/lib/deeplinks';

/**
 * Incoming system URLs (universal links https://futureup.az/lms/..., futureup://...) are mapped
 * to app routes before Expo Router resolves them.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  try {
    return mapLinkToRoute(path) ?? '/';
  } catch {
    return '/';
  }
}
