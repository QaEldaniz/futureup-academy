import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert, Pressable, Switch, View } from 'react-native';
import { HabitCard } from '@/components/HabitCard';
import { Card, EmptyView, ErrorView, Icon, ListRow, LoadingView, Row, Screen, T } from '@/components/ui';
import { qk, useHabit } from '@/hooks/queries';
import { endpoints } from '@/lib/api';
import type { Habit } from '@/lib/api/types';
import { GOAL_OPTIONS, isSameGoal } from '@/lib/habit';
import { useI18n } from '@/lib/i18n';
import { radius, space, useTheme } from '@/lib/theme';

function addDays(date: string, n: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Streak, freezes, vacation mode and the daily goal (M4-01 / M4-02). */
export default function HabitScreen() {
  const { t, dateLocale } = useI18n();
  const { c } = useTheme();
  const qc = useQueryClient();
  const habit = useHabit();
  const update = useMutation({
    mutationFn: endpoints.updateHabit,
    onSuccess: (h) => qc.setQueryData<Habit | null>(qk.habit, h),
    onError: () => Alert.alert(t('somethingWentWrong'), t('mTryAgainLater')),
  });

  if (habit.isPending) return <LoadingView />;
  if (habit.isError && !habit.data) return <ErrorView error={habit.error} onRetry={() => habit.refetch()} />;
  if (!habit.data) return <Screen><EmptyView icon="flame-outline" title={t('mHabitUnavailable')} /></Screen>;
  const h = habit.data;
  const onVacation = !!h.vacationUntil && h.vacationUntil >= h.today.date;
  const tz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return null; } })();

  return (
    <Screen refreshing={habit.isRefetching} onRefresh={() => habit.refetch()} testID="habit-screen">
      <HabitCard habit={h} />
      <Row gap={space.md}>
        <Card style={{ flex: 1 }}><T v="faint">{t('mBestStreak')}</T><T v="h2">{h.bestStreak}</T></Card>
        <Card style={{ flex: 1 }}><T v="faint">{t('mFreezesTitle')}</T><T v="h2">❄️ {h.freezes}</T></Card>
      </Row>
      <T v="faint">{t('mFreezesHint')}</T>

      <Card>
        <T v="h3">{t('mDailyGoal')}</T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          {GOAL_OPTIONS.map((g) => {
            const on = isSameGoal(g, h.dailyGoal);
            return (
              <Pressable key={`${g.type}${g.value}`} testID={`goal-${g.type}-${g.value}`} onPress={() => update.mutate({ dailyGoal: g })}
                style={{ paddingHorizontal: space.lg, paddingVertical: space.md, borderRadius: radius.md, backgroundColor: on ? c.primary : c.surfaceAlt }}>
                <T color={on ? c.onPrimary : c.text} style={{ fontWeight: '700' }}>
                  {g.type === 'minutes' ? t('mGoalMinutes', { n: g.value }) : t('mGoalOneLesson')}
                </T>
              </Pressable>
            );
          })}
        </View>
        <T v="faint">{t('mGoalHint')}</T>
      </Card>

      <Card style={{ paddingVertical: space.xs }}>
        <ListRow icon="snow-outline" title={t('mVacation')}
          subtitle={onVacation ? t('mVacationUntil', { date: new Date(`${h.vacationUntil}T12:00:00Z`).toLocaleDateString(dateLocale) }) : t('mVacationHint')}
          right={<Switch trackColor={{ false: c.border, true: c.success }} value={onVacation} onValueChange={(on) => update.mutate({ vacationUntil: on ? addDays(h.today.date, 7) : null })} />} />
        <ListRow icon="alarm-outline" title={t('mReminders')} subtitle={h.preferredHour != null ? t('mReminderAt', { h: String(h.preferredHour).padStart(2, '0') }) : t('mRemindersHint')}
          right={<Switch trackColor={{ false: c.border, true: c.success }} value={h.remindersEnabled} onValueChange={(on) => update.mutate({ remindersEnabled: on })} />} />
        {h.remindersEnabled ? (
          <Row style={{ justifyContent: 'space-between', paddingBottom: space.md }}>
            <Pressable onPress={() => update.mutate({ preferredHour: ((h.preferredHour ?? 19) + 23) % 24 })} hitSlop={10}><Icon name="remove-circle-outline" size={28} color={c.accent} /></Pressable>
            <T v="h3">{String(h.preferredHour ?? 19).padStart(2, '0')}:00</T>
            <Pressable onPress={() => update.mutate({ preferredHour: ((h.preferredHour ?? 19) + 1) % 24 })} hitSlop={10}><Icon name="add-circle-outline" size={28} color={c.accent} /></Pressable>
          </Row>
        ) : null}
      </Card>
      {tz && tz !== h.timezone ? (
        <Card>
          <T v="small">{t('mTimezoneDiffers', { server: h.timezone, device: tz })}</T>
          <Pressable onPress={() => update.mutate({ timezone: tz })}><T color={c.accent} style={{ fontWeight: '700' }}>{t('mUseDeviceTimezone')}</T></Pressable>
        </Card>
      ) : null}
      <T v="faint">{t('mHabitRules')}</T>
    </Screen>
  );
}
