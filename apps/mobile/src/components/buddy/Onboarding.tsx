/**
 * First-run tour: a small carousel over a dimmed screen. Opens once per student after the first
 * login and again from Profile → "How to use the app". Skippable, with progress dots,
 * screen-reader friendly (the step text is announced on change), no slide animation with
 * reduce motion on.
 */
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Modal, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Icon, type IconName } from '@/components/ui';
import { useFeatures } from '@/lib/appConfig';
import { useBuddy } from '@/lib/buddy/BuddyProvider';
import { onboardingSteps } from '@/lib/buddy/onboarding';
import { useI18n } from '@/lib/i18n';
import { useReduceMotion } from '@/lib/motion';
import { useSession } from '@/lib/session';
import { font, radius, space, useTheme } from '@/lib/theme';
import { Robot } from './Robot';

export function Onboarding() {
  const { onboardingOpen, closeOnboarding } = useBuddy();
  const { locked } = useSession();
  const visible = onboardingOpen && !locked;
  if (!visible) return null;
  return <Tour onClose={closeOnboarding} />;
}

function Tour({ onClose }: { onClose: () => void }) {
  const { c } = useTheme();
  const { t } = useI18n();
  const features = useFeatures();
  const reduce = useReduceMotion();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const steps = onboardingSteps(features);
  const [i, setI] = useState(0);
  const [fade] = useState(() => new Animated.Value(1));
  const step = steps[i];
  const last = i === steps.length - 1;

  useEffect(() => {
    const s = steps[i];
    AccessibilityInfo.announceForAccessibility(`${t('mOnbStepOf', { n: i + 1, total: steps.length })}. ${t(s.titleKey)}. ${s.textKeys.map((k) => t(k)).join(' ')}`);
    if (reduce) { fade.setValue(1); return; }
    fade.setValue(0);
    Animated.timing(fade, { toValue: 1, duration: 220, useNativeDriver: true }).start();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- announce on step change only
  }, [i]);

  const go = (d: number) => setI((x) => Math.max(0, Math.min(steps.length - 1, x + d)));
  const translateX = fade.interpolate({ inputRange: [0, 1], outputRange: [16, 0] });
  const cardWidth = Math.min(420, width - 2 * space.lg);

  return (
    <Modal visible transparent animationType={reduce ? 'none' : 'fade'} onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: c.overlay, alignItems: 'center', justifyContent: 'center', paddingTop: insets.top, paddingBottom: insets.bottom }}
        accessibilityViewIsModal>
        <View testID="onboarding" style={{
          width: cardWidth, maxHeight: height - insets.top - insets.bottom - 2 * space.lg, backgroundColor: c.surface, borderRadius: radius.xl,
          borderWidth: 1, borderColor: c.border, padding: space.xl, gap: space.md,
        }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={{ color: c.textMuted, fontSize: font.xs, fontWeight: '700' }}>{t('mOnbStepOf', { n: i + 1, total: steps.length })}</Text>
            {!last ? (
              <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button" testID="onboarding-skip">
                <Text style={{ color: c.accent, fontWeight: '700', fontSize: font.sm }}>{t('mOnbSkip')}</Text>
              </Pressable>
            ) : null}
          </View>
          <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: space.md }}>
            <Animated.View style={{ gap: space.md, opacity: fade, transform: [{ translateX }] }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
                {step.id === 'buddy' ? <Robot size={52} speaking /> : (
                  <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: c.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name={step.icon as IconName} size={26} color={c.accent} />
                  </View>
                )}
                <Text accessibilityRole="header" style={{ flex: 1, color: c.text, fontSize: font.lg, fontWeight: '800' }} testID={`onboarding-step-${step.id}`}>{t(step.titleKey)}</Text>
              </View>
              {step.textKeys.map((k) => (
                <Text key={k} style={{ color: c.textMuted, fontSize: font.md, lineHeight: 22 }}>{t(k)}</Text>
              ))}
            </Animated.View>
          </ScrollView>
          <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 6 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {steps.map((s, k) => (
              <View key={s.id} style={{ width: k === i ? 18 : 7, height: 7, borderRadius: 4, backgroundColor: k === i ? c.primary : c.border }} />
            ))}
          </View>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            {i > 0 ? <Button kind="secondary" title={t('mOnbBack')} onPress={() => go(-1)} style={{ flex: 1 }} testID="onboarding-back" /> : null}
            <Button title={last ? t('mOnbDone') : t('mOnbNext')} icon={last ? 'checkmark' : 'arrow-forward'} onPress={last ? onClose : () => go(1)}
              style={{ flex: 1 }} testID={last ? 'onboarding-done' : 'onboarding-next'} />
          </View>
        </View>
      </View>
    </Modal>
  );
}
