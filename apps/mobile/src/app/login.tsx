import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Logo } from '@/components/Gates';
import { Button, Input, T, type TextInputRef } from '@/components/ui';
import { isApiError } from '@/lib/api/errors';
import { useI18n, type Locale } from '@/lib/i18n';
import { NotStudentError, useSession } from '@/lib/session';
import { radius, space, useTheme } from '@/lib/theme';

export default function LoginScreen() {
  const { t, locale, setLocale } = useI18n();
  const { c } = useTheme();
  const { signIn } = useSession();
  const insets = useSafeAreaInsets();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pwRef = useRef<TextInputRef>(null);

  const submit = async () => {
    if (!email.trim() || !password) { setError(t('mLoginRequired')); return; }
    setBusy(true);
    setError(null);
    try {
      await signIn(email, password);
    } catch (e) {
      if (e instanceof NotStudentError || (isApiError(e) && e.code === 'MOBILE_STUDENTS_ONLY')) setError(t('mStudentsOnly'));
      else if (isApiError(e) && e.code === 'ACCOUNT_LOCKED') setError(t('mAccountLocked', { min: String(e.meta.minutes ?? 15) }));
      else if (isApiError(e) && e.code === 'ACCOUNT_PENDING_APPROVAL') setError(t('mAccountPending'));
      else if (isApiError(e) && e.code === 'RATE_LIMITED') setError(t('mTooManyAttempts'));
      else if (isApiError(e) && e.isNetwork) setError(t('mOfflineText'));
      else if (isApiError(e) && (e.status === 401 || e.status === 400)) setError(t('mInvalidCredentials'));
      else setError(t('somethingWentWrong'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: space.xl, paddingTop: insets.top + space.xl, gap: space.lg }} keyboardShouldPersistTaps="handled">
        <Logo height={60} />
        <View style={{ gap: 4, marginTop: space.lg }}>
          <T v="title" style={{ textAlign: 'center' }}>{t('mLoginTitle')}</T>
          <T v="muted" style={{ textAlign: 'center' }}>{t('mLoginSubtitle')}</T>
        </View>
        <Input
          testID="login-email" label={t('email')} value={email} onChangeText={setEmail}
          autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="username"
          returnKeyType="next" onSubmitEditing={() => pwRef.current?.focus()} placeholder="name@example.com"
        />
        <View>
          <Input
            ref={pwRef} testID="login-password" label={t('mPassword')} value={password} onChangeText={setPassword}
            secureTextEntry={!show} autoComplete="password" textContentType="password" returnKeyType="go" onSubmitEditing={submit}
          />
          <Pressable onPress={() => setShow((s) => !s)} hitSlop={8} style={{ position: 'absolute', right: 12, top: 34 }}>
            <T v="small" color={c.accent} style={{ fontWeight: '700' }}>{show ? t('cpHide') : t('cpShow')}</T>
          </Pressable>
        </View>
        {error ? (
          <View testID="login-error" style={{ backgroundColor: c.dangerBg, borderRadius: radius.md, padding: space.md }}>
            <T color={c.danger}>{error}</T>
          </View>
        ) : null}
        <Button testID="login-submit" title={t('mSignIn')} onPress={submit} loading={busy} />
        <Button title={t('mForgotPassword')} kind="ghost" onPress={() => router.push('/forgot-password')} />
        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: space.sm, marginTop: space.lg }}>
          {(['az', 'ru', 'en'] as Locale[]).map((l) => (
            <Pressable key={l} onPress={() => setLocale(l)} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: l === locale ? c.surfaceAlt : 'transparent' }}>
              <T v="small" color={l === locale ? c.text : c.textMuted} style={{ fontWeight: '700' }}>{l.toUpperCase()}</T>
            </Pressable>
          ))}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
