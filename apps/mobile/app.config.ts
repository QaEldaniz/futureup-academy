import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * FutureUp Academy — student app.
 *
 * Environment (all optional, nothing secret is baked into the bundle):
 *   EXPO_PUBLIC_API_URL      API origin (default: http://localhost:4000 in development, https://futureup.az otherwise)
 *   EXPO_PUBLIC_SENTRY_DSN   Sentry DSN; Sentry is disabled when it is absent
 *   EAS_PROJECT_ID           EAS project id (enables EAS Update + Expo push tokens)
 *   SENTRY_ORG / SENTRY_PROJECT  enable the Sentry config plugin (source maps upload on EAS)
 *   APP_VARIANT              development | preview | production (set by eas.json)
 */
const VERSION = '1.0.0';
const variant = process.env.APP_VARIANT ?? 'development';
const projectId = process.env.EAS_PROJECT_ID;

export default ({ config }: ConfigContext): ExpoConfig => {
  const plugins: ExpoConfig['plugins'] = [
    'expo-router',
    [
      'expo-splash-screen',
      { backgroundColor: '#0B1224', image: './assets/images/splash-icon.png', imageWidth: 160 },
    ],
    'expo-secure-store',
    'expo-sqlite',
    'expo-localization',
    [
      'expo-local-authentication',
      { faceIDPermission: 'FutureUp Academy uses Face ID to unlock your saved session.' },
    ],
    [
      'expo-image-picker',
      {
        photosPermission: 'FutureUp Academy needs access to your photos to attach them to assignments.',
        cameraPermission: 'FutureUp Academy needs the camera to photograph your work for assignments.',
        microphonePermission: false,
      },
    ],
    ['expo-notifications', { color: '#CC2030' }],
    'expo-updates',
  ];
  if (process.env.SENTRY_ORG && process.env.SENTRY_PROJECT) {
    plugins.push(['@sentry/react-native/expo', { organization: process.env.SENTRY_ORG, project: process.env.SENTRY_PROJECT }]);
  }

  return {
    ...config,
    name: variant === 'production' ? 'FutureUp Academy' : variant === 'preview' ? 'FutureUp (Preview)' : 'FutureUp (Dev)',
    slug: 'futureup-academy',
    owner: process.env.EAS_OWNER,
    version: VERSION,
    orientation: 'portrait',
    icon: './assets/images/icon.png',
    scheme: 'futureup',
    userInterfaceStyle: 'automatic',
    ios: {
      bundleIdentifier: 'az.futureup.app',
      supportsTablet: true,
      associatedDomains: ['applinks:futureup.az'],
      infoPlist: {
        ITSAppUsesNonExemptEncryption: false,
        CFBundleAllowMixedLocalizations: true,
        CFBundleLocalizations: ['az', 'ru', 'en'],
      },
    },
    android: {
      package: 'az.futureup.app',
      adaptiveIcon: { backgroundColor: '#0B1224', foregroundImage: './assets/images/adaptive-icon.png' },
      intentFilters: [
        {
          action: 'VIEW',
          autoVerify: true,
          data: [
            { scheme: 'https', host: 'futureup.az', pathPrefix: '/lms/student' },
            { scheme: 'https', host: 'futureup.az', pathPattern: '/.*/lms/student.*' },
          ],
          category: ['BROWSABLE', 'DEFAULT'],
        },
      ],
      predictiveBackGestureEnabled: false,
    },
    plugins,
    runtimeVersion: { policy: 'appVersion' },
    updates: projectId ? { url: `https://u.expo.dev/${projectId}`, checkAutomatically: 'ON_LOAD' } : { enabled: false },
    extra: {
      appVariant: variant,
      ...(projectId ? { eas: { projectId } } : {}),
    },
  };
};
