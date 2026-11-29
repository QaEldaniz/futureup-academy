import Constants from 'expo-constants';

/** App version sent as X-App-Version and compared with /api/app/config minVersion. */
export const APP_VERSION: string = Constants.expoConfig?.version ?? '1.0.0';

/** API origin without a trailing slash and without /api. */
export const API_URL: string = (process.env.EXPO_PUBLIC_API_URL || (__DEV__ ? 'http://localhost:4000' : 'https://futureup.az'))
  .replace(/\/+$/, '')
  .replace(/\/api$/, '');

/** Public site, used for "open in browser" fallbacks. */
export const SITE_URL = 'https://futureup.az';

export const SENTRY_DSN: string | undefined = process.env.EXPO_PUBLIC_SENTRY_DSN || undefined;

export const EAS_PROJECT_ID: string | undefined =
  (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;
