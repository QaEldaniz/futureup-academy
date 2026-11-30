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

/** Privacy manifest entry: never used for tracking; linked to the student unless it is diagnostics. */
function collected(type: string, linked: boolean, ...purposes: string[]) {
  return {
    NSPrivacyCollectedDataType: type,
    NSPrivacyCollectedDataTypeLinked: linked,
    NSPrivacyCollectedDataTypeTracking: false,
    NSPrivacyCollectedDataTypePurposes: purposes.length ? purposes : ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
  };
}
const variant = process.env.APP_VARIANT ?? 'development';
const projectId = process.env.EAS_PROJECT_ID || 'ed594805-224a-459d-841a-c2e50acfe7a2';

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
    ['expo-notifications', { color: '#CC2030', icon: './assets/images/notification-icon.png' }],
    'expo-updates',
    [
      'expo-widgets',
      {
        // App Group shared by the app and the WidgetKit extension (group.az.futureup.app)
        widgets: [
          {
            name: 'StudyWidget',
            displayName: 'FutureUp',
            description: 'Streak, daily goal and your next lesson',
            ios: { supportedFamilies: ['systemSmall', 'systemMedium'], initialLayout: 'src/widgets/StudyWidget.tsx' },
            android: null,
          },
        ],
      },
    ],
  ];
  if (process.env.SENTRY_ORG && process.env.SENTRY_PROJECT) {
    plugins.push(['@sentry/react-native/expo', { organization: process.env.SENTRY_ORG, project: process.env.SENTRY_PROJECT }]);
  }

  return {
    ...config,
    name: variant === 'production' ? 'FutureUp Academy' : variant === 'preview' ? 'FutureUp (Preview)' : 'FutureUp (Dev)',
    slug: 'futureup-academy',
    owner: process.env.EAS_OWNER || 'eldaniz-qa',
    version: VERSION,
    orientation: 'portrait',
    icon: './assets/images/icon.png',
    scheme: 'futureup',
    userInterfaceStyle: 'automatic',
    ios: {
      bundleIdentifier: 'az.futureup.app',
      // 1.0 is phone-only (no iPad screenshots / layouts yet)
      supportsTablet: false,
      // Universal links need https://futureup.az/.well-known/apple-app-site-association (and
      // assetlinks.json for Android) on the server; until they exist the links open the website.
      associatedDomains: ['applinks:futureup.az'],
      privacyManifests: {
        NSPrivacyTracking: false,
        NSPrivacyTrackingDomains: [],
        NSPrivacyCollectedDataTypes: [
          collected('NSPrivacyCollectedDataTypeName', true),
          collected('NSPrivacyCollectedDataTypeEmailAddress', true),
          collected('NSPrivacyCollectedDataTypePhotosorVideos', true),
          collected('NSPrivacyCollectedDataTypeOtherUserContent', true),
          collected('NSPrivacyCollectedDataTypeDeviceID', true),
          collected('NSPrivacyCollectedDataTypeProductInteraction', true),
          collected('NSPrivacyCollectedDataTypeCrashData', false, 'NSPrivacyCollectedDataTypePurposeAppFunctionality', 'NSPrivacyCollectedDataTypePurposeAnalytics'),
          collected('NSPrivacyCollectedDataTypePerformanceData', false, 'NSPrivacyCollectedDataTypePurposeAppFunctionality', 'NSPrivacyCollectedDataTypePurposeAnalytics'),
        ],
        NSPrivacyAccessedAPITypes: [
          { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults', NSPrivacyAccessedAPITypeReasons: ['CA92.1'] },
          { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp', NSPrivacyAccessedAPITypeReasons: ['C617.1'] },
          { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategorySystemBootTime', NSPrivacyAccessedAPITypeReasons: ['35F9.1'] },
          { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryDiskSpace', NSPrivacyAccessedAPITypeReasons: ['E174.1'] },
        ],
      },
      infoPlist: {
        ITSAppUsesNonExemptEncryption: false,
        CFBundleAllowMixedLocalizations: true,
        CFBundleLocalizations: ['az', 'ru', 'en'],
      },
    },
    android: {
      package: 'az.futureup.app',
      googleServicesFile: './google-services.json',
      adaptiveIcon: {
        foregroundImage: './assets/images/adaptive-foreground.png',
        backgroundImage: './assets/images/adaptive-background.png',
        monochromeImage: './assets/images/adaptive-monochrome.png',
        backgroundColor: '#0B1224',
      },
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
