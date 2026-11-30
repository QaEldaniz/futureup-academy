import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { Alert, View } from 'react-native';
import { Button, Card, EmptyView, ErrorView, Icon, LoadingView, Pill, Row, Screen, T } from '@/components/ui';
import { qk } from '@/hooks/queries';
import { useActivitySection } from '@/lib/activity';
import { endpoints } from '@/lib/api';
import type { AttemptSummary, StudentQuiz } from '@/lib/api/types';
import { formatDate, useI18n } from '@/lib/i18n';
import { attemptStatusLabel } from '@/lib/labels';
import { scoreTier } from '@/lib/quizVisual';
import { space, useTheme } from '@/lib/theme';

function AttemptLine({ label, a, passingScore }: { label: string; a: AttemptSummary; passingScore: number | null }) {
  const { t, dateLocale } = useI18n();
  const { c } = useTheme();
  const done = a.status !== 'IN_PROGRESS';
  return (
    <Row style={{ justifyContent: 'space-between' }}>
      <T v="small">{label} · {formatDate(a.completedAt ?? a.startedAt, dateLocale, true)}{a.status === 'TIMED_OUT' ? ` · ${attemptStatusLabel(a.status, t)}` : ''}</T>
      {done ? (
        <Button small kind="ghost" title={a.score != null ? `${scoreTier(a.score, null, passingScore)?.emoji ?? ''} ${a.score}%`.trim() : t('statusPending')} icon="eye-outline"
          onPress={() => router.push(`/results/${a.id}`)} />
      ) : <T v="small" color={c.info}>{t('statusInProgress')}</T>}
    </Row>
  );
}

function QuizCard({ quiz, courseId, highlight }: { quiz: StudentQuiz; courseId: string; highlight: boolean }) {
  const { t } = useI18n();
  const { c } = useTheme();
  const n = quiz.questionsPerAttempt ? Math.min(quiz.questionsPerAttempt, quiz._count.questions) : quiz._count.questions;
  const start = () => {
    const go = () => router.push(`/course/${courseId}/quiz/${quiz.id}`);
    if (quiz.hasInProgress) return go();
    Alert.alert(quiz.title, [
      `${n} ${t('questions')}`,
      quiz.timeLimit ? `${quiz.timeLimit} ${t('min')}` : null,
      quiz.unlimitedAttempts ? null : t('mAttemptsLeft', { n: Math.max(0, quiz.maxAttempts - quiz.attemptsUsed) }),
    ].filter(Boolean).join(' · '), [
      { text: t('cancel'), style: 'cancel' },
      { text: t('startQuiz'), onPress: go },
    ]);
  };
  return (
    <Card testID={`quiz-card-${quiz.id}`} style={highlight ? { borderColor: c.primary, borderWidth: 1.5 } : undefined}>
      <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <T v="h3" style={{ flex: 1 }}>{quiz.title}</T>
        {quiz.kind === 'EXAM' ? <Pill tone="warning" label={t('coKindEXAM')} /> : null}
      </Row>
      {quiz.description ? <T v="muted" numberOfLines={3}>{quiz.description}</T> : null}
      <Row style={{ flexWrap: 'wrap' }}>
        <Pill icon="help-circle-outline" label={`${n} ${t('questions')}`} />
        {quiz.timeLimit ? <Pill icon="time-outline" tone="info" label={`${quiz.timeLimit} ${t('min')}`} /> : null}
        <Pill icon="repeat" label={`${quiz.attemptsUsed}/${quiz.unlimitedAttempts ? '∞' : quiz.maxAttempts} ${t('attempts')}`} />
        {quiz.passingScore ? <Pill icon="ribbon-outline" tone="success" label={`${t('pass')} ${quiz.passingScore}%`} /> : null}
        {quiz.passed != null ? <Pill tone={quiz.passed ? 'success' : 'danger'} label={quiz.passed ? t('statusPassed') : t('statusNotPassed')} /> : null}
      </Row>
      {quiz.bestAttempt ? <AttemptLine label={t('bestScore')} a={quiz.bestAttempt} passingScore={quiz.passingScore} /> : null}
      {quiz.lastAttempt && quiz.lastAttempt.id !== quiz.bestAttempt?.id ? <AttemptLine label={t('mLastAttempt')} a={quiz.lastAttempt} passingScore={quiz.passingScore} /> : null}
      <View style={{ marginTop: space.xs }}>
        {quiz.locked && !quiz.hasInProgress ? (
          <Row><Icon name="lock-closed" size={16} color={c.textFaint} /><T v="muted">{t('testLockedShort')}</T></Row>
        ) : quiz.hasInProgress ? (
          <Button testID={`quiz-continue-${quiz.id}`} title={t('continueQuiz')} icon="play-forward" onPress={start} />
        ) : quiz.canRetake ? (
          <Button testID={`quiz-start-${quiz.id}`} title={quiz.attemptsUsed > 0 ? t('retake') : t('startQuiz')} icon="play" onPress={start} />
        ) : (
          <T v="muted">{t('noAttemptsLeft')}</T>
        )}
      </View>
    </Card>
  );
}

/** Tests of the course (lesson quizzes and module exams; practice tests live on the website). */
export default function QuizzesScreen() {
  const { courseId, highlight } = useLocalSearchParams<{ courseId: string; highlight?: string }>();
  useActivitySection('quizzes', courseId);
  const { t } = useI18n();
  const q = useQuery({ queryKey: qk.quizzes(courseId), queryFn: () => endpoints.courseQuizzes(courseId) });

  if (q.isPending) return <LoadingView />;
  if (q.isError && !q.data) return <ErrorView error={q.error} onRetry={() => q.refetch()} />;
  // Highlighted first, then open tests in lesson order, then exams / tests not opened yet
  const rank = (x: StudentQuiz) => (x.id === highlight ? -1 : x.locked && !x.hasInProgress ? 2 : x.kind === 'EXAM' ? 1 : 0);
  const sorted = (q.data ?? [])
    .filter((x) => x.kind !== 'PRACTICE')
    .sort((a, b) => rank(a) - rank(b) || (a.lesson?.order ?? 9999) - (b.lesson?.order ?? 9999));

  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => q.refetch()} testID="quizzes-screen">
      {sorted.length === 0
        ? <EmptyView icon="help-circle-outline" title={t('noQuizzesAvailable')} text={t('noQuizzesPublished')} />
        : sorted.map((quiz) => <QuizCard key={quiz.id} quiz={quiz} courseId={courseId} highlight={quiz.id === highlight} />)}
    </Screen>
  );
}
