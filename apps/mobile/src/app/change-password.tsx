import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Logo } from '@/components/Gates';
import { Button, Icon, Input, Screen, T } from '@/components/ui';
import { api, endpoints } from '@/lib/api';
import { isApiError } from '@/lib/api/errors';
import { useI18n } from '@/lib/i18n';
import { passwordRules } from '@/lib/password';
import { useSession } from '@/lib/session';
import { radius, space, useTheme } from '@/lib/theme';

const ERRORS: Record<string, string> = {
  INVALID_CURRENT_PASSWORD: 'cpErrInvalidCurrent',
  PASSWORD_SAME_AS_CURRENT: 'cpErrSame',
  PASSWORD_REQUIRED: 'cpErrRequired',
};

/** Forced (temporary password) or voluntary password change. */
export default function ChangePasswordScreen() {
  const { t } = useI18n();
  const { c } = useTheme();
  const { mustChangePassword, passwordChanged, signOut } = useSession();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const rules = passwordRules(next, current, repeat);

  const submit = async () => {
    if (!current || !next || !repeat) return setError(t('cpErrRequired'));
    if (next !== repeat) return setError(t('cpErrMismatch'));
    if (!rules.slice(0, 3).every((r) => r.ok)) return setError(t('cpErrWeak'));
    if (!rules[3].ok) return setError(t('cpErrSame'));
    setBusy(true); setError(null);
    try {
      const tokens = await api.getTokens();
      await endpoints.changePassword(current, next, tokens?.refreshToken ?? null);
      setDone(true);
      const forced = mustChangePassword;
      passwordChanged();
      if (!forced) setTimeout(() => router.back(), 900);
    } catch (e) {
      if (isApiError(e) && ERRORS[e.code]) setError(t(ERRORS[e.code]));
      else if (isApiError(e) && e.code?.startsWith('PASSWORD_')) setError(t('cpErrWeak'));
      else if (isApiError(e) && e.isNetwork) setError(t('mOfflineText'));
      else setError(t('cpErrGeneric'));
    } finally { setBusy(false); }
  };

  return (
    <Screen edges={mustChangePassword ? 'top' : 'none'} testID="change-password">
      {mustChangePassword ? (
        <View style={{ gap: space.sm }}>
          <Logo height={44} />
          <T v="h2" style={{ marginTop: space.md }}>{t('cpForcedTitle')}</T>
          <T v="muted">{t('cpForcedHint')}</T>
        </View>
      ) : null}
      <Input testID="cp-current" label={t('cpCurrent')} value={current} onChangeText={setCurrent} secureTextEntry autoComplete="current-password" textContentType="password" />
      <Input testID="cp-new" label={t('cpNew')} value={next} onChangeText={setNext} secureTextEntry autoComplete="new-password" textContentType="newPassword" />
      <Input testID="cp-repeat" label={t('cpRepeat')} value={repeat} onChangeText={setRepeat} secureTextEntry autoComplete="new-password" textContentType="newPassword" />
      <View style={{ backgroundColor: c.surface, borderRadius: radius.md, padding: space.md, gap: 6 }}>
        <T v="label">{t('cpRequirements')}</T>
        {rules.map((r) => (
          <View key={r.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name={r.ok ? 'checkmark-circle' : 'ellipse-outline'} size={16} color={r.ok ? c.success : c.textFaint} />
            <T v="small" color={r.ok ? c.success : c.textMuted}>{t(r.key)}</T>
          </View>
        ))}
      </View>
      {error ? <View style={{ backgroundColor: c.dangerBg, borderRadius: radius.md, padding: space.md }}><T color={c.danger}>{error}</T></View> : null}
      {done ? <View style={{ backgroundColor: c.successBg, borderRadius: radius.md, padding: space.md }}><T color={c.success}>{t('cpSuccess')}</T></View> : null}
      <Button testID="cp-submit" title={busy ? t('cpSubmitting') : t('cpSubmit')} onPress={submit} loading={busy} />
      {mustChangePassword ? <Button title={t('signOut')} kind="ghost" onPress={() => signOut()} /> : null}
    </Screen>
  );
}
