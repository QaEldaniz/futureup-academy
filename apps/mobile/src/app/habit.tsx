import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert, Pressable, Switch, View } from 'react-native';
import { HabitCard } from '@/components/HabitCard';
import { Card, EmptyView, ErrorView, Icon, ListRow, LoadingView, Row, Screen, T } from '@/components/ui';
import { qk, useHabit } from '@/hooks/queries';
import { endpoints } from '@/lib/api';
import { useFeatures } from '@/lib/appConfig';
import { errorText } from '@/lib/labels';
import type { Habit } from '@/lib/api/types';
import { GOAL_OPTIONS, isSameGoal, reminderTime } from '@/lib/habit';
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
  const features = useFeatures();
  const update = useMutation({
    mutationFn: endpoints.updateHabit,
    onSuccess: (h) => qc.setQueryData<Habit | null>(qk.habit, h),
    onError: (e) => Alert.alert(t('somethingWentWrong'), errorText(e, t, 'mTryAgainLater')),
  });

  if (habit.isPending) return <LoadingView />;
  if (habit.isError && !habit.data) return <ErrorView error={habit.error} onRetry={() => habit.refetch()} />;
  if (!habit.data || !features.habit) return <Screen><EmptyView icon="flame-outline" title={t('mHabitUnavailable')} /></Screen>;
  const h = habit.data;
  const onVacation = !!h.vacationUntil && h.vacationUntil >= h.today.date;
  const rt = reminderTime(h);
  const hh = String(rt.hour).padStart(2, '0');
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
        {h.today.quizzesCompleted != null || h.today.assignmentsSubmitted != null ? (
          <T v="small" testID="habit-today-extra">{t('mTodayExtra', { quizzes: h.today.quizzesCompleted ?? 0, assignments: h.today.assignmentsSubmitted ?? 0 })}</T>
        ) : null}
      </Card>

      <Card style={{ paddingVertical: space.xs }}>
        <ListRow icon="snow-outline" title={t('mVacation')}
          subtitle={onVacation ? t('mVacationUntil', { date: new Date(`${h.vacationUntil}T12:00:00Z`).toLocaleDateString(dateLocale) }) : t('mVacationHint')}
          right={<Switch trackColor={{ false: c.border, true: c.success }} value={onVacation} onValueChange={(on) => update.mutate({ vacationUntil: on ? addDays(h.today.date, 7) : null })} />} />
        {features.reminders ? (
          <>
            <ListRow icon="alarm-outline" title={t('mReminders')} subtitle={!h.remindersEnabled ? t('mRemindersHint') : rt.auto ? t('mReminderAuto', { h: hh }) : t('mReminderAt', { h: hh })}
              right={<Switch trackColor={{ false: c.border, true: c.success }} value={h.remindersEnabled} onValueChange={(on) => update.mutate({ remindersEnabled: on })} />} />
            {h.remindersEnabled ? (
              <Row style={{ justifyContent: 'space-between', paddingBottom: space.md }}>
                <Pressable onPress={() => update.mutate({ preferredHour: (rt.hour + 23) % 24 })} hitSlop={10}><Icon name="remove-circle-outline" size={28} color={c.accent} /></Pressable>
                <View style={{ alignItems: 'center' }}>
                  <T v="h3" testID="reminder-hour">{hh}:00</T>
                  {rt.auto ? <T v="faint">{t('mAuto')}</T> : null}
                </View>
                <Pressable onPress={() => update.mutate({ preferredHour: (rt.hour + 1) % 24 })} hitSlop={10}><Icon name="add-circle-outline" size={28} color={c.accent} /></Pressable>
              </Row>
            ) : null}
            {h.remindersEnabled && !rt.auto ? (
              <Pressable testID="reminder-auto" onPress={() => update.mutate({ preferredHour: null })} style={{ paddingBottom: space.md }}>
                <T color={c.accent} style={{ fontWeight: '700', textAlign: 'center' }}>{t('mReminderUseAuto')}</T>
              </Pressable>
            ) : null}
          </>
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
