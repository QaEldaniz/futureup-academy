import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';
import { Celebration } from '@/components/Celebration';
import { FutureMartCard } from '@/components/FutureMartCard';
import { Markdown } from '@/components/Markdown';
import { MaterialViewer } from '@/components/MaterialViewer';
import { Button, Card, ErrorView, Icon, LoadingView, Pill, Row, Screen, T, type Tone } from '@/components/ui';
import { qk } from '@/hooks/queries';
import { useActivitySection } from '@/lib/activity';
import { useBuddyScreen } from '@/lib/buddy/BuddyProvider';
import { endpoints } from '@/lib/api';
import type { Celebration as CelebrationData, LessonDetail } from '@/lib/api/types';
import { formatDate, useI18n } from '@/lib/i18n';
import { maybeAskPushPermission } from '@/lib/push';
import { radius, space, useTheme } from '@/lib/theme';

function assignmentBadge(a: LessonDetail['assignments'][number]): { key: string; tone: Tone; grade?: string } {
  const s = a.submissions?.[0];
  if (!s || s.status === 'NOT_SUBMITTED') return { key: 'statusNotSubmitted', tone: 'neutral' };
  if (s.status === 'GRADED') return { key: 'statusGraded', tone: 'success', grade: `${s.grade ?? '—'}/${a.maxScore}` };
  if (s.status === 'RETURNED') return { key: 'statusReturned', tone: 'warning' };
  return { key: 'statusSubmitted', tone: 'info' };
}

function quizBadge(q: LessonDetail['quizzes'][number]): { key: string; tone: Tone } {
  const a = q.attempts?.[0];
  if (!a) return { key: 'mNotTaken', tone: 'neutral' };
  if (a.status === 'IN_PROGRESS') return { key: 'statusInProgress', tone: 'info' };
  if (a.score == null || q.passingScore == null) return { key: 'statusCompleted', tone: 'info' };
  return a.score >= q.passingScore ? { key: 'statusPassed', tone: 'success' } : { key: 'statusNotPassed', tone: 'danger' };
}

export default function LessonScreen() {
  const { courseId, lessonId } = useLocalSearchParams<{ courseId: string; lessonId: string }>();
  useActivitySection('lesson', courseId, lessonId);
  const { t, tField, dateLocale } = useI18n();
  const { c } = useTheme();
  const qc = useQueryClient();
  const [active, setActive] = useState(0);
  const [celebration, setCelebration] = useState<{ data: CelebrationData | null } | null>(null);
  const startedMarked = useRef(false);

  const q = useQuery({ queryKey: qk.lesson(courseId, lessonId), queryFn: () => endpoints.lesson(courseId, lessonId) });
  const lesson = q.data;
  useBuddyScreen(lesson ? { section: 'lesson', courseId, lessonId, title: tField(lesson, 'title') } : null);

  // Opening a lesson marks it IN_PROGRESS, like the website
  useEffect(() => {
    if (!lesson || startedMarked.current || lesson.progress?.status !== 'NOT_STARTED') return;
    startedMarked.current = true;
    endpoints.lessonProgress(courseId, lessonId, 'IN_PROGRESS').catch(() => {});
  }, [lesson, courseId, lessonId]);

  const complete = useMutation({
    mutationFn: () => endpoints.lessonProgress(courseId, lessonId, 'COMPLETED'),
    onSuccess: (data) => {
      qc.setQueryData<LessonDetail>(qk.lesson(courseId, lessonId), (prev) => prev ? { ...prev, progress: { ...prev.progress, status: 'COMPLETED' } } : prev);
      qc.invalidateQueries({ queryKey: qk.course(courseId) });
      qc.invalidateQueries({ queryKey: qk.courses });
      qc.invalidateQueries({ queryKey: qk.habit });
      setCelebration({ data: data?.celebration ?? null });
    },
    onError: () => Alert.alert(t('somethingWentWrong'), t('mTryAgainLater')),
  });

  const closeCelebration = () => {
    setCelebration(null);
    // Push permission is asked after the first completed lesson, with our explanation first
    maybeAskPushPermission(() => new Promise((resolve) => {
      Alert.alert(t('mPushAskTitle'), t('mPushAskText'), [
        { text: t('mNotNow'), style: 'cancel', onPress: () => resolve(false) },
        { text: t('mAllow'), onPress: () => resolve(true) },
      ]);
    }));
  };

  if (q.isPending) return <LoadingView />;
  if (q.isError && !lesson) return <ErrorView error={q.error} onRetry={() => q.refetch()} />;
  const l = lesson!;
  const materials = l.materials ?? [];
  const current = materials[Math.min(active, Math.max(0, materials.length - 1))];
  const done = l.progress?.status === 'COMPLETED';
  const desc = tField(l, 'desc');

  return (
    <>
      <Stack.Screen options={{ title: `${t('lesson')} ${l.number}` }} />
      <Screen refreshing={q.isRefetching} onRefresh={() => q.refetch()} testID="lesson-screen">
        <View style={{ gap: 6 }}>
          <T v="faint">{tField(l.course, 'title')} · {t('lesson')} {l.navigation?.current} {t('of')} {l.navigation?.total}</T>
          <T v="h2" testID="lesson-title">{tField(l, 'title')}</T>
          {desc !== '—' ? <Markdown muted>{desc}</Markdown> : null}
        </View>

        {materials.length > 1 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
            {materials.map((m, i) => (
              <Pressable key={m.id} onPress={() => setActive(i)} testID={`material-tab-${i}`}
                style={{ paddingHorizontal: space.md, paddingVertical: 8, borderRadius: radius.pill, backgroundColor: i === active ? c.primary : c.surface, borderWidth: 1, borderColor: i === active ? c.primary : c.border }}>
                <T v="small" color={i === active ? c.onPrimary : c.text} style={{ fontWeight: '600' }} numberOfLines={1}>{m.title}</T>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}
        {current ? <MaterialViewer key={current.id} material={current} /> : null}

        {done ? (
          <View testID="lesson-completed" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, padding: space.md, borderRadius: radius.md, backgroundColor: c.successBg }}>
            <Icon name="checkmark-circle" size={20} color={c.success} />
            <T color={c.success} style={{ fontWeight: '700' }}>{t('statusCompleted')}</T>
          </View>
        ) : (
          <Button testID="mark-complete" title={t('markComplete')} icon="checkmark-circle-outline" kind="success" loading={complete.isPending} onPress={() => complete.mutate()} />
        )}

        {(l.assignments?.length || l.quizzes?.length) ? (
          <Card>
            <T v="h3">{t('mLessonTasks')}</T>
            {l.assignments.map((a) => {
              const b = assignmentBadge(a);
              return (
                <Pressable key={a.id} testID={`lesson-assignment-${a.id}`} onPress={() => router.push(`/assignment/${a.id}?courseId=${courseId}`)}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm }}>
                  <Icon name="clipboard-outline" size={20} color={c.accent} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <T v="faint">{t('mAssignment')}</T>
                    <T numberOfLines={2} style={{ fontWeight: '600' }}>{a.title}</T>
                    {a.dueDate ? <T v="faint">{t('due')} {formatDate(a.dueDate, dateLocale)}</T> : null}
                  </View>
                  <Pill tone={b.tone} label={b.grade ? `${t(b.key)} ${b.grade}` : t(b.key)} />
                </Pressable>
              );
            })}
            {l.quizzes.map((qz) => {
              const b = quizBadge(qz);
              const best = qz.attempts?.[0]?.score;
              return (
                <Pressable key={qz.id} testID={`lesson-quiz-${qz.id}`} onPress={() => router.push(`/course/${courseId}/quizzes?highlight=${qz.id}`)}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm }}>
                  <Icon name="help-circle-outline" size={20} color={c.accent} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <T v="faint">{t('mQuiz')}</T>
                    <T numberOfLines={2} style={{ fontWeight: '600' }}>{qz.title}</T>
                    <T v="faint">
                      {qz._count?.questions ?? 0} {t('questions')}{qz.timeLimit ? ` · ${qz.timeLimit} ${t('min')}` : ''}{best != null ? ` · ${t('bestScore')}: ${Math.round(best)}%` : ''}
                    </T>
                  </View>
                  <Pill tone={b.tone} label={t(b.key)} />
                </Pressable>
              );
            })}
          </Card>
        ) : null}

        <FutureMartCard courseId={courseId} lessonId={lessonId} />

        <Row style={{ justifyContent: 'space-between' }}>
          {l.navigation?.prev ? (
            <Button small kind="secondary" icon="chevron-back" title={t('previous')} onPress={() => router.replace(`/course/${courseId}/lesson/${l.navigation.prev!.id}`)} />
          ) : <View />}
          {l.navigation?.next ? (
            <Button small testID="next-lesson" icon="chevron-forward" title={t('next')} onPress={() => router.replace(`/course/${courseId}/lesson/${l.navigation.next!.id}`)} />
          ) : <View />}
        </Row>
      </Screen>
      <Celebration visible={!!celebration} data={celebration?.data ?? null} lessonNumber={l.number} onClose={closeCelebration} />
    </>
  );
}
