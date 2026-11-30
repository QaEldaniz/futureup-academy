import { useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Switch, View } from 'react-native';
import { Card, Divider, ListRow, Row, Screen, Segmented, T } from '@/components/ui';
import { qk, useHabit } from '@/hooks/queries';
import { APP_VERSION } from '@/config';
import { endpoints } from '@/lib/api';
import { useFeatures } from '@/lib/appConfig';
import { useBuddy } from '@/lib/buddy/BuddyProvider';
import { useI18n, type Locale } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { useTheme, type ThemeMode } from '@/lib/theme';
import { space } from '@/lib/theme';

export default function ProfileScreen() {
  const { t, choice, setLocale } = useI18n();
  const { c, mode, setMode } = useTheme();
  const { user, signOut, biometricEnabled, setBiometricEnabled } = useSession();
  const habit = useHabit();
  const features = useFeatures();
  const xp = useQuery({ queryKey: qk.gamification, queryFn: endpoints.gamification });
  const [busy, setBusy] = useState(false);
  const buddy = useBuddy();

  const confirmLogout = () => Alert.alert(t('signOut'), t('mSignOutConfirm'), [
    { text: t('cancel'), style: 'cancel' },
    { text: t('signOut'), style: 'destructive', onPress: () => signOut() },
  ]);

  const deleteAccount = () => Alert.alert(t('mDeleteAccount'), t('mDeleteAccountText'), [
    { text: t('cancel'), style: 'cancel' },
    {
      text: t('mDeleteAccountConfirm'), style: 'destructive', onPress: async () => {
        setBusy(true);
        try {
          const r = await endpoints.deleteAccountRequest();
          if (r === null) {
            Alert.alert(t('mDeleteAccount'), t('mDeleteAccountUnavailable'));
            return;
          }
          Alert.alert(t('mDeleteAccount'), t('mDeleteAccountDone'));
          await signOut();
        } catch {
          Alert.alert(t('somethingWentWrong'), t('mTryAgainLater'));
        } finally { setBusy(false); }
      },
    },
  ]);

  const toggleBio = async (on: boolean) => {
    const ok = await setBiometricEnabled(on);
    if (!ok && on) Alert.alert(t('mBiometric'), t('mBiometricUnavailable'));
  };

  const toggleReminders = async (on: boolean) => {
    try {
      await endpoints.updateHabit({ remindersEnabled: on });
      habit.refetch();
    } catch {
      Alert.alert(t('somethingWentWrong'), t('mTryAgainLater'));
    }
  };

  return (
    <Screen testID="profile-screen">
      <Card>
        <Row gap={space.md}>
          {user?.photo ? <Image source={{ uri: user.photo }} style={{ width: 56, height: 56, borderRadius: 28 }} />
            : <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: c.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}><T v="h2">{(user?.name || '?').slice(0, 1).toUpperCase()}</T></View>}
          <View style={{ flex: 1 }}>
            <T v="h3" testID="profile-name">{user?.name}</T>
            <T v="muted" testID="profile-email">{user?.email}</T>
          </View>
        </Row>
        {xp.data ? (
          <Row style={{ justifyContent: 'space-around', marginTop: space.sm }}>
            <View style={{ alignItems: 'center' }}><T v="h3">{xp.data.xpTotal}</T><T v="faint">{t('totalXP')}</T></View>
            <View style={{ alignItems: 'center' }}><T v="h3">#{xp.data.rank}</T><T v="faint">{t('rank')}</T></View>
            <View style={{ alignItems: 'center' }}><T v="h3">{xp.data.earnedBadges}/{xp.data.totalBadges}</T><T v="faint">{t('badges')}</T></View>
          </Row>
        ) : null}
      </Card>

      <Card>
        <T v="label">{t('mLanguage')}</T>
        <Segmented<'auto' | Locale>
          testID="language-switch"
          value={choice ?? 'auto'}
          onChange={(k) => setLocale(k === 'auto' ? null : k)}
          options={[{ key: 'auto', label: t('mAuto') }, { key: 'az', label: 'AZ' }, { key: 'ru', label: 'RU' }, { key: 'en', label: 'EN' }]}
        />
        <T v="label" style={{ marginTop: space.md }}>{t('mTheme')}</T>
        <Segmented<ThemeMode>
          testID="theme-switch"
          value={mode}
          onChange={setMode}
          options={[{ key: 'dark', label: t('mThemeDark') }, { key: 'light', label: t('mThemeLight') }, { key: 'system', label: t('mThemeSystem') }]}
        />
      </Card>

      <Card style={{ paddingVertical: space.xs }}>
        {habit.data && features.habit ? (
          <>
            <ListRow icon="flame-outline" title={t('mHabitTitle')} subtitle={t('mHabitSubtitle')} onPress={() => router.push('/habit')} testID="profile-habit" />
            <Divider />
            {features.reminders ? (
              <>
                <ListRow icon="alarm-outline" title={t('mReminders')} subtitle={t('mRemindersHint')}
                  right={<Switch testID="profile-reminders" trackColor={{ false: c.border, true: c.success }} value={habit.data.remindersEnabled} onValueChange={toggleReminders} />} />
                <Divider />
              </>
            ) : null}
          </>
        ) : null}
        <ListRow icon="finger-print" title={t('mBiometric')} subtitle={t('mBiometricHint')}
          right={<Switch trackColor={{ false: c.border, true: c.success }} testID="biometric-switch" value={biometricEnabled} onValueChange={toggleBio} />} />
        <Divider />
        <ListRow icon="key-outline" title={t('navChangePassword')} onPress={() => router.push('/change-password')} testID="profile-change-password" />
        <Divider />
        <ListRow icon="clipboard-outline" title={t('myAssignments')} onPress={() => router.push('/assignments')} />
      </Card>

      <Card style={{ paddingVertical: space.xs }}>
        <ListRow icon="chatbubble-ellipses-outline" title={t('mBuddyTips')} subtitle={t('mBuddyTipsHint')}
          right={<Switch testID="profile-buddy-tips" accessibilityLabel={t('mBuddyTips')} trackColor={{ false: c.border, true: c.success }} value={!buddy.muted} onValueChange={(on) => buddy.setMuted(!on)} />} />
        <Divider />
        {features.aiTutor ? (
          <>
            <ListRow icon="sparkles-outline" title={t('aiTutor')} onPress={() => buddy.openChat()} testID="profile-ai-tutor" />
            <Divider />
          </>
        ) : null}
        <ListRow icon="help-buoy-outline" title={t('mHowToUse')} onPress={buddy.openOnboarding} testID="profile-how-to-use" />
      </Card>

      <Card style={{ paddingVertical: space.xs }}>
        <ListRow icon="log-out-outline" title={t('signOut')} onPress={confirmLogout} testID="logout" />
        <Divider />
        <ListRow icon="trash-outline" title={t('mDeleteAccount')} danger onPress={busy ? undefined : deleteAccount} testID="delete-account" />
      </Card>
      <T v="faint" style={{ textAlign: 'center' }}>FutureUp Academy · v{APP_VERSION}</T>
    </Screen>
  );
}
