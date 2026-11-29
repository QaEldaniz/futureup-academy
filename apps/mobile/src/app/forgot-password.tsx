import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Button, Input, Screen, T } from '@/components/ui';
import { endpoints } from '@/lib/api';
import { isApiError } from '@/lib/api/errors';
import { useI18n } from '@/lib/i18n';
import { radius, space, useTheme } from '@/lib/theme';
import { passwordRules } from '@/lib/password';

/** Same flow as the website: e-mail -> 6-digit code -> new password. */
export default function ForgotPasswordScreen() {
  const { t } = useI18n();
  const { c } = useTheme();
  const [step, setStep] = useState<'email' | 'code' | 'done'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    if (!email.trim()) return setError(t('mLoginRequired'));
    setBusy(true); setError(null);
    try {
      await endpoints.forgotPassword(email.trim());
      setStep('code');
    } catch (e) {
      setError(isApiError(e) && e.isNetwork ? t('mOfflineText') : t('somethingWentWrong'));
    } finally { setBusy(false); }
  };

  const reset = async () => {
    const rules = passwordRules(pw, '');
    if (!code.trim() || !pw) return setError(t('cpErrRequired'));
    if (!rules.slice(0, 3).every((r) => r.ok)) return setError(t('cpErrWeak'));
    setBusy(true); setError(null);
    try {
      await endpoints.resetPassword(email.trim(), code.trim(), pw);
      setStep('done');
    } catch (e) {
      setError(isApiError(e) && e.isNetwork ? t('mOfflineText') : isApiError(e) && e.status === 400 ? t('mInvalidCode') : t('somethingWentWrong'));
    } finally { setBusy(false); }
  };

  return (
    <Screen>
      {step === 'email' && (
        <>
          <T v="muted">{t('mForgotHint')}</T>
          <Input label={t('email')} value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
          <Button title={t('mSendCode')} onPress={send} loading={busy} />
        </>
      )}
      {step === 'code' && (
        <>
          <T v="muted">{t('mCodeSent', { email: email.trim() })}</T>
          <Input label={t('mResetCode')} value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} autoComplete="one-time-code" textContentType="oneTimeCode" />
          <Input label={t('cpNew')} value={pw} onChangeText={setPw} secureTextEntry textContentType="newPassword" autoComplete="new-password" />
          <Button title={t('mResetPassword')} onPress={reset} loading={busy} />
        </>
      )}
      {step === 'done' && (
        <>
          <T v="h3">{t('mResetDone')}</T>
          <Button title={t('mSignIn')} onPress={() => router.back()} />
        </>
      )}
      {error ? (
        <View style={{ backgroundColor: c.dangerBg, borderRadius: radius.md, padding: space.md }}>
          <T color={c.danger}>{error}</T>
        </View>
      ) : null}
    </Screen>
  );
}
