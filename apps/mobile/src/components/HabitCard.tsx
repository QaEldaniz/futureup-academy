import { router } from 'expo-router';
import { View } from 'react-native';
import type { Habit } from '@/lib/api/types';
import { goalProgress, lastSevenDays, pluralCategory, streakState } from '@/lib/habit';
import { useI18n } from '@/lib/i18n';
import { space, useTheme } from '@/lib/theme';
import { Ring } from './Ring';
import { Card, Icon, Row, T } from './ui';

/** Streak flame + daily goal ring + the last 7 days (M4-01 / M4-02). Data from GET /api/student/habit. */
export function HabitCard({ habit, compact }: { habit: Habit; compact?: boolean }) {
  const { t, locale } = useI18n();
  const { c } = useTheme();
  const g = goalProgress(habit);
  const state = streakState(habit);
  const days = lastSevenDays(habit);
  const flame = state === 'active' ? '#F97316' : state === 'vacation' ? c.info : state === 'atRisk' ? c.warning : c.textFaint;
  const dayWord = t(`mDay_${pluralCategory(habit.streak, locale)}`);
  const goalText = g.unit === 'minutes'
    ? t('mGoalMinutesProgress', { done: Math.min(g.done, 999), target: g.target })
    : t('mGoalLessonsProgress', { done: g.done, target: g.target });

  return (
    <Card testID="habit-card" onPress={compact ? () => router.push('/habit') : undefined} accessibilityLabel={t('mHabitTitle')}>
      <Row gap={space.lg}>
        <Ring ratio={g.ratio} size={76} testID="goal-ring">
          {g.met ? <Icon name="checkmark" size={28} color={c.success} /> : <T v="h3">{Math.round(g.ratio * 100)}%</T>}
        </Ring>
        <View style={{ flex: 1, gap: 4 }}>
          <Row gap={6}>
            <Icon name={state === 'vacation' ? 'snow' : 'flame'} size={22} color={flame} />
            <T v="h2" testID="streak-count">{habit.streak}</T>
            <T v="muted">{dayWord}</T>
          </Row>
          <T v="small">{state === 'vacation' ? t('mStreakVacation') : state === 'atRisk' ? t('mStreakAtRisk') : state === 'active' ? t('mStreakDone') : t('mStreakStart')}</T>
          <T v="small" color={g.met ? c.success : c.textMuted} style={{ fontWeight: '600' }}>{t('mDailyGoal')}: {goalText}</T>
          {habit.freezes > 0 ? <T v="faint">❄️ {t('mFreezes', { n: habit.freezes })}</T> : null}
        </View>
      </Row>
      {!compact || true ? (
        <Row style={{ justifyContent: 'space-between', marginTop: space.xs }}>
          {days.map((d) => (
            <View key={d.date} style={{ alignItems: 'center', gap: 4 }}>
              <View testID={`day-${d.date}`} accessibilityLabel={d.met ? t('mDayMet') : d.frozen ? t('mDayFrozen') : undefined} style={{
                width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center',
                backgroundColor: d.met ? c.successBg : d.frozen ? c.infoBg : c.surfaceAlt, borderWidth: d.isToday ? 2 : 0, borderColor: c.primary,
              }}>
                {d.met ? <Icon name="checkmark" size={14} color={c.success} />
                  : d.frozen ? <Icon name="snow" size={14} color={c.info} testID={`day-frozen-${d.date}`} /> : null}
              </View>
              <T v="faint">{new Date(`${d.date}T12:00:00Z`).toLocaleDateString(locale === 'ru' ? 'ru-RU' : locale === 'en' ? 'en-GB' : 'az-Latn-AZ', { weekday: 'narrow' })}</T>
            </View>
          ))}
        </Row>
      ) : null}
    </Card>
  );
}
