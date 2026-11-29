import { Image } from 'expo-image';
import * as Linking from 'expo-linking';
import { useEffect } from 'react';
import { Alert, Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { APP_VERSION } from '@/config';
import type { AppConfig } from '@/lib/api/types';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { radius, space, useTheme } from '@/lib/theme';
import { hasUnsentWork, unsentWork } from '@/lib/unsentWork';
import { Button, Icon, T } from './ui';

export function Logo({ height = 56 }: { height?: number }) {
  return (
    <View style={{ backgroundColor: '#FFFFFF', borderRadius: radius.lg, paddingHorizontal: space.lg, paddingVertical: space.md, alignSelf: 'center' }}>
      <Image source={require('../../assets/images/logo.png')} style={{ height, width: height * (521 / 194) }} contentFit="contain" accessibilityLabel="FutureUp Academy" />
    </View>
  );
}

/** minVersion from /api/app/config is higher than this build. */
export function UpdateRequired({ config }: { config: AppConfig | null }) {
  const { t } = useI18n();
  const { c } = useTheme();
  const url = Platform.OS === 'ios' ? config?.storeUrls?.ios : config?.storeUrls?.android;
  return (
    <View testID="update-required" style={{ flex: 1, backgroundColor: c.bg, alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.lg }}>
      <Logo />
      <Icon name="arrow-up-circle" size={56} color={c.primary} />
      <T v="h2" style={{ textAlign: 'center' }}>{t('mUpdateTitle')}</T>
      <T v="muted" style={{ textAlign: 'center' }}>{t('mUpdateText', { current: APP_VERSION, min: config?.minVersion ?? '' })}</T>
      {url ? <Button title={t('mUpdateButton')} icon="download-outline" onPress={() => Linking.openURL(url)} /> : null}
    </View>
  );
}

/** Face ID / fingerprint unlock of a saved session. */
export function LockScreen() {
  const { t } = useI18n();
  const { c } = useTheme();
  const { unlock, signOut, user } = useSession();
  const insets = useSafeAreaInsets();
  useEffect(() => { unlock(); }, [unlock]);
  // Signing in with the password signs out first, which deletes the local data: warn when that
  // includes quiz answers not sent yet or assignment drafts.
  const usePassword = () => {
    const w = unsentWork();
    if (!hasUnsentWork(w)) { signOut(); return; }
    const parts = [
      w.quizAnswers > 0 ? t('mUnsentQuizAnswers', { n: w.quizAnswers }) : null,
      w.drafts > 0 ? t('mUnsentDrafts', { n: w.drafts }) : null,
    ].filter(Boolean).join('\n');
    Alert.alert(t('mUnsentTitle'), `${t('mUnsentText')}\n\n${parts}`, [
      { text: t('cancel'), style: 'cancel' },
      { text: t('mUnsentSignOut'), style: 'destructive', onPress: () => signOut() },
    ]);
  };
  return (
    <View testID="lock-screen" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: c.bg, alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.lg, paddingTop: insets.top, zIndex: 200 }}>
      <Logo />
      <Icon name="finger-print" size={56} color={c.accent} />
      <T v="h2" style={{ textAlign: 'center' }}>{t('mLockTitle')}</T>
      {user?.name ? <T v="muted">{user.name}</T> : null}
      <Button title={t('mUnlock')} icon="lock-open-outline" onPress={() => unlock()} style={{ alignSelf: 'stretch' }} />
      <Button testID="lock-use-password" title={t('mUsePassword')} kind="ghost" onPress={usePassword} />
    </View>
  );
}
