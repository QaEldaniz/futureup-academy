import { QueryClientProvider } from '@tanstack/react-query';
import * as Notifications from 'expo-notifications';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider as NavThemeProvider, router } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef } from 'react';
import { View } from 'react-native';
import { BuddyLayer } from '@/components/buddy/BuddyLayer';
import { Onboarding } from '@/components/buddy/Onboarding';
import { LockScreen, UpdateRequired } from '@/components/Gates';
import { OfflineBanner } from '@/components/OfflineBanner';
import { noteUserInput, startActivityTracking } from '@/lib/activity';
import { useAppConfig } from '@/lib/appConfig';
import { BuddyProvider } from '@/lib/buddy/BuddyProvider';
import { mapLinkToRoute } from '@/lib/deeplinks';
import { I18nProvider, useI18n } from '@/lib/i18n';
import { linkFromResponse, registerPushToken } from '@/lib/push';
import { queryClient, wireReactQuery } from '@/lib/queryClient';
import { initSentry, withSentry } from '@/lib/sentry';
import { SessionProvider, useSession } from '@/lib/session';
import { ThemeProvider, useTheme } from '@/lib/theme';

initSentry();
wireReactQuery();
SplashScreen.preventAutoHideAsync().catch(() => {});

function useNotificationNavigation(enabled: boolean) {
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const open = (r: Notifications.NotificationResponse | null) => {
      if (!r) return;
      const id = r.notification.request.identifier;
      if (handled.current === id) return;
      handled.current = id;
      const route = mapLinkToRoute(linkFromResponse(r)) ?? '/notifications';
      router.push(route as never);
    };
    Notifications.getLastNotificationResponseAsync().then(open).catch(() => {});
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, [enabled]);
}

function RootNavigator() {
  const { c } = useTheme();
  const { t, locale } = useI18n();
  const { status, mustChangePassword, locked } = useSession();
  const { updateRequired, config } = useAppConfig();
  const signedIn = status === 'signedIn';

  useEffect(() => {
    if (status !== 'loading') SplashScreen.hideAsync().catch(() => {});
  }, [status]);

  useEffect(() => {
    if (!signedIn || mustChangePassword) return;
    return startActivityTracking();
  }, [signedIn, mustChangePassword]);

  // POST /api/devices at launch, after every login and when the language changes (push texts
  // are sent in the device locale). Repeats with nothing changed are skipped.
  useEffect(() => {
    if (!signedIn || mustChangePassword) return;
    registerPushToken(locale);
  }, [signedIn, mustChangePassword, locale]);

  // Notification texts come from the server in the Accept-Language of the request: refetch them
  // in the new language (shown as returned, never translated on the phone).
  const firstLocale = useRef(locale);
  useEffect(() => {
    if (locale === firstLocale.current) return;
    firstLocale.current = locale;
    queryClient.invalidateQueries({ queryKey: ['notifications'] });
  }, [locale]);

  useNotificationNavigation(signedIn && !mustChangePassword && !locked);

  if (status === 'loading') return <View style={{ flex: 1, backgroundColor: c.bg }} />;
  if (updateRequired) return <UpdateRequired config={config} />;

  const navTheme = c.scheme === 'dark'
    ? { ...DarkTheme, colors: { ...DarkTheme.colors, background: c.bg, card: c.surface, text: c.text, border: c.border, primary: c.primary } }
    : { ...DefaultTheme, colors: { ...DefaultTheme.colors, background: c.bg, card: c.surface, text: c.text, border: c.border, primary: c.primary } };

  return (
    <NavThemeProvider value={navTheme}>
      <View style={{ flex: 1, backgroundColor: c.bg }} onTouchStart={noteUserInput}>
        <Stack screenOptions={{ headerTintColor: c.text, headerStyle: { backgroundColor: c.surface }, headerTitleStyle: { color: c.text }, headerBackButtonDisplayMode: 'minimal', contentStyle: { backgroundColor: c.bg } }}>
          <Stack.Protected guard={!signedIn}>
            <Stack.Screen name="login" options={{ headerShown: false }} />
            <Stack.Screen name="forgot-password" options={{ title: t('mForgotTitle') }} />
          </Stack.Protected>
          <Stack.Protected guard={signedIn && !mustChangePassword}>
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="course/[courseId]/index" options={{ title: t('course') }} />
            <Stack.Screen name="course/[courseId]/lesson/[lessonId]" options={{ title: t('lesson') }} />
            <Stack.Screen name="course/[courseId]/quizzes" options={{ title: t('quizzes') }} />
            <Stack.Screen name="course/[courseId]/quiz/[quizId]" options={{ title: t('mQuiz'), gestureEnabled: false }} />
            <Stack.Screen name="course/[courseId]/assignments" options={{ title: t('assignments') }} />
            <Stack.Screen name="assignment/[assignmentId]" options={{ title: t('mAssignment') }} />
            <Stack.Screen name="assignments" options={{ title: t('myAssignments') }} />
            <Stack.Screen name="results/[attemptId]" options={{ title: t('results') }} />
            <Stack.Screen name="habit" options={{ title: t('mHabitTitle') }} />
            <Stack.Screen name="tutor" options={{ title: t('aiTutor') }} />
          </Stack.Protected>
          <Stack.Protected guard={signedIn}>
            <Stack.Screen name="change-password" options={{ title: t('cpTitle'), headerShown: !mustChangePassword }} />
          </Stack.Protected>
        </Stack>
        <BuddyLayer />
        <OfflineBanner />
        <Onboarding />
        {signedIn && locked ? <LockScreen /> : null}
      </View>
      <StatusBar style={c.scheme === 'dark' ? 'light' : 'dark'} />
    </NavThemeProvider>
  );
}

function RootLayout() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <I18nProvider>
          <SessionProvider>
            <BuddyProvider>
              <RootNavigator />
            </BuddyProvider>
          </SessionProvider>
        </I18nProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default withSentry(RootLayout);
