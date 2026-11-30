import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { Animated, Easing, Modal, View } from 'react-native';
import type { Celebration as CelebrationData } from '@/lib/api/types';
import { pluralCategory } from '@/lib/habit';
import { useI18n } from '@/lib/i18n';
import { useReduceMotion } from '@/lib/motion';
import { radius, space, useTheme } from '@/lib/theme';
import { Button, Icon, Row, T } from './ui';

const CONFETTI = ['🎉', '✨', '⭐️', '🎊', '🔥', '💫', '🏆', '✨'];

/**
 * "Lesson completed" celebration (M4-03). Numbers come from the server's `celebration`
 * (xpAwarded, streak, goalMet, lessonNumber); with an older API only the lesson number is shown.
 */
export function Celebration({ visible, data, lessonNumber, title, message, onClose }: {
  visible: boolean; data: CelebrationData | null; lessonNumber?: string; onClose: () => void;
  /** headline instead of "Lesson N completed!" (e.g. a passed quiz) */
  title?: string;
  /** line instead of "keep the streak going" */
  message?: string;
}) {
  const { t, locale } = useI18n();
  const { c } = useTheme();
  const [scale] = useState(() => new Animated.Value(0.6));
  const [fall] = useState(() => new Animated.Value(0));
  const reduceMotion = useReduceMotion();

  useEffect(() => {
    if (visible) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    if (reduceMotion) { scale.setValue(1); fall.setValue(1); return; } // no bounce, no falling confetti
    scale.setValue(0.6);
    fall.setValue(0);
    Animated.parallel([
      Animated.spring(scale, { toValue: 1, friction: 5, tension: 90, useNativeDriver: true }),
      Animated.timing(fall, { toValue: 1, duration: 1600, easing: Easing.out(Easing.quad), useNativeDriver: true }),
    ]).start();
  }, [visible, scale, fall, reduceMotion]);

  const number = data?.lessonNumber || lessonNumber;
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: c.overlay, alignItems: 'center', justifyContent: 'center', padding: space.xl }}>
        {CONFETTI.map((e, i) => (
          <Animated.Text key={i} style={{
            position: 'absolute', top: '18%', left: `${8 + i * 11}%`, fontSize: 28,
            opacity: fall.interpolate({ inputRange: [0, 0.8, 1], outputRange: [1, 1, 0] }),
            transform: [{ translateY: fall.interpolate({ inputRange: [0, 1], outputRange: [-40, 220 + (i % 3) * 60] }) }],
          }}>{e}</Animated.Text>
        ))}
        <Animated.View testID="celebration" style={{ transform: [{ scale }], width: '100%', maxWidth: 380, backgroundColor: c.surface, borderRadius: radius.xl, padding: space.xl, gap: space.md, alignItems: 'center' }}>
          <Icon name="trophy" size={56} color="#FBBF24" />
          <T v="h2" style={{ textAlign: 'center' }}>{title ?? t('mLessonDone', { n: number ?? '' })}</T>
          {data ? (
            <Row gap={space.lg} style={{ marginTop: space.sm }}>
              <View style={{ alignItems: 'center' }}>
                <T v="title" color={c.primary}>+{data.xpAwarded}</T>
                <T v="small">XP</T>
              </View>
              <View style={{ alignItems: 'center' }}>
                <Row gap={4}><Icon name="flame" size={24} color="#F97316" /><T v="title">{data.streak}</T></Row>
                <T v="small">{t(`mDay_${pluralCategory(data.streak, locale)}`)}</T>
              </View>
            </Row>
          ) : null}
          {data?.goalMet ? <T color={c.success} style={{ fontWeight: '700' }}>{t('mGoalReached')}</T> : null}
          <T v="muted" style={{ textAlign: 'center' }}>{message ?? t('mKeepGoing')}</T>
          <Button testID="celebration-close" title={t('mContinue')} onPress={onClose} style={{ alignSelf: 'stretch' }} />
        </Animated.View>
      </View>
    </Modal>
  );
}
