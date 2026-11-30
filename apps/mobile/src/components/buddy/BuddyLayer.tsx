/**
 * Floating buddy: the robot docked bottom-right (above the tab bar on tab screens, above the
 * bottom buttons elsewhere) and its speech bubble. Hidden while a quiz is being taken, in the chat,
 * on the lock / password screens, while the tour is open and while the keyboard is up.
 */
import { usePathname } from 'expo-router';
import { useEffect, useState } from 'react';
import { Animated, Pressable, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui';
import { useFeatures } from '@/lib/appConfig';
import { useBuddy } from '@/lib/buddy/BuddyProvider';
import type { Bubble } from '@/lib/buddy/rules';
import { useI18n } from '@/lib/i18n';
import { useReduceMotion } from '@/lib/motion';
import { useSession } from '@/lib/session';
import { font, radius, space, useTheme } from '@/lib/theme';
import { Robot } from './Robot';

const TAB_PATHS = new Set(['/', '/courses', '/grades', '/notifications', '/profile']);
/** default height of the js-tabs bar without the bottom inset */
const TAB_BAR = 49;
const ROBOT = 56;

/** Routes where the robot must not be shown (quiz taking, the chat itself, auth screens). */
export function robotHiddenOn(pathname: string): boolean {
  return /^\/course\/[^/]+\/quiz\/[^/]+/.test(pathname)
    || pathname.startsWith('/tutor')
    || pathname.startsWith('/change-password')
    || pathname.startsWith('/login')
    || pathname.startsWith('/forgot-password');
}

/** Distance of the robot from the bottom of the window. */
export function robotBottom(pathname: string, insetBottom: number): number {
  return TAB_PATHS.has(pathname) ? insetBottom + TAB_BAR + space.md : insetBottom + 88;
}

function SpeechBubble({ bubble, maxWidth }: { bubble: Bubble; maxWidth: number }) {
  const { c } = useTheme();
  const { t } = useI18n();
  const { act, closeBubble } = useBuddy();
  const reduce = useReduceMotion();
  const [appear] = useState(() => new Animated.Value(reduce ? 1 : 0));
  useEffect(() => {
    if (reduce) { appear.setValue(1); return; }
    Animated.spring(appear, { toValue: 1, friction: 7, tension: 80, useNativeDriver: true }).start();
  }, [appear, reduce]);
  const scale = appear.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1] });
  const text = t(bubble.textKey, bubble.params);

  return (
    <Animated.View
      testID={`buddy-bubble-${bubble.rule}`}
      accessibilityLiveRegion="polite"
      style={{
        maxWidth, alignSelf: 'flex-end', backgroundColor: c.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: c.border,
        padding: space.md, paddingRight: space.xl + space.sm, gap: space.sm, opacity: appear, transform: [{ scale }],
        shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 8,
      }}
    >
      <Text style={{ color: c.text, fontSize: font.sm, lineHeight: 20 }}>{text}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {bubble.actions.map((a, i) => {
          const primary = i === 0 && a.kind !== 'dismiss';
          return (
            <Pressable key={`${a.kind}-${a.labelKey}`} testID={`buddy-action-${i}`} onPress={() => act(a)} accessibilityRole="button"
              hitSlop={6}
              style={({ pressed }) => ({
                minHeight: 36, paddingHorizontal: space.md, borderRadius: radius.pill, justifyContent: 'center',
                backgroundColor: primary ? c.primary : c.surfaceAlt, opacity: pressed ? 0.8 : 1,
              })}>
              <Text style={{ color: primary ? c.onPrimary : c.text, fontWeight: '700', fontSize: font.sm }}>{t(a.labelKey)}</Text>
            </Pressable>
          );
        })}
      </View>
      <Pressable onPress={closeBubble} accessibilityRole="button" accessibilityLabel={t('mBuddyClose')} hitSlop={10} testID="buddy-bubble-close"
        style={{ position: 'absolute', top: 6, right: 6, width: 32, height: 32, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="close" size={18} color={c.textMuted} />
      </Pressable>
      {/* tail towards the robot */}
      <View style={{
        position: 'absolute', bottom: -7, right: (ROBOT + 8) / 2 - 7, width: 14, height: 14, backgroundColor: c.surface,
        borderRightWidth: 1, borderBottomWidth: 1, borderColor: c.border, transform: [{ rotate: '45deg' }],
      }} />
    </Animated.View>
  );
}

export function BuddyLayer() {
  const { c } = useTheme();
  const { t } = useI18n();
  const { locked } = useSession();
  const features = useFeatures();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { enabled, bubble, keyboardOpen, onboardingOpen, openChat, currentScreen } = useBuddy();

  if (!enabled || locked || onboardingOpen || keyboardOpen || robotHiddenOn(pathname)) return null;

  const bottom = robotBottom(pathname, insets.bottom);
  const maxWidth = Math.min(320, width - 2 * space.lg);
  const onRobot = () => {
    const s = currentScreen();
    openChat(s ? { courseId: s.courseId, lessonId: s.lessonId, assignmentId: s.assignmentId } : undefined);
  };

  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', right: space.md, bottom, left: space.lg, alignItems: 'flex-end', gap: space.sm }}>
      {bubble ? <SpeechBubble key={bubble.key} bubble={bubble} maxWidth={maxWidth} /> : null}
      <Pressable
        testID="buddy-robot"
        onPress={onRobot}
        accessibilityRole="button"
        accessibilityLabel={t('mBuddyA11y')}
        accessibilityHint={features.aiTutor ? t('mBuddyA11yHint') : t('mBuddyA11yHintNoAi')}
        hitSlop={8}
        style={({ pressed }) => ({
          width: ROBOT + 8, height: ROBOT + 8, borderRadius: (ROBOT + 8) / 2, alignItems: 'center', justifyContent: 'center',
          backgroundColor: c.scheme === 'dark' ? 'rgba(18,28,51,0.85)' : 'rgba(255,255,255,0.9)', borderWidth: 1, borderColor: c.border,
          opacity: pressed ? 0.85 : 1,
        })}
      >
        <Robot size={ROBOT - 6} speaking={!!bubble} />
      </Pressable>
    </View>
  );
}
