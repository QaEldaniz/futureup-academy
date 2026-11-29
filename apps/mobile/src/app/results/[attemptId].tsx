import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { Markdown } from '@/components/Markdown';
import { Button, Card, ErrorView, Icon, LoadingView, Pill, Row, Screen, T } from '@/components/ui';
import { qk } from '@/hooks/queries';
import { endpoints } from '@/lib/api';
import type { QuizResult, ReviewAnswer } from '@/lib/api/types';
import { useI18n } from '@/lib/i18n';
import { space, useTheme } from '@/lib/theme';

function optionText(a: ReviewAnswer, ids: unknown): string {
  const list = Array.isArray(ids) ? ids : ids == null ? [] : [ids];
  const opts = a.question.options ?? [];
  return list.map((id) => opts.find((o) => o.id === id)?.text ?? String(id)).join(', ');
}

/** Score in % and points, pass/fail, time, and the answer review with explanations (if the teacher allows it). */
export default function ResultsScreen() {
  const { attemptId, notAccepted } = useLocalSearchParams<{ attemptId: string; notAccepted?: string }>();
  const notAcceptedList = (notAccepted ?? '').split(',').filter((x) => /^\d+$/.test(x));
  const { t } = useI18n();
  const { c } = useTheme();
  const q = useQuery<QuizResult>({ queryKey: qk.results(attemptId), queryFn: () => endpoints.quizResults(attemptId), staleTime: Infinity });

  if (q.isPending) return <LoadingView />;
  if (q.isError && !q.data) return <ErrorView error={q.error} onRetry={() => q.refetch()} />;
  const r = q.data!;
  const manual = r.hasManualGrading ?? (r.score == null);
  const time = r.timeSpentSec ?? null;
  const scoreColor = r.score == null ? c.textMuted : r.score >= 70 ? c.success : r.score >= 50 ? c.warning : c.danger;

  return (
    <Screen testID="results-screen">
      <Card style={{ alignItems: 'center', gap: space.md }}>
        <Icon name={r.passed === true ? 'trophy' : r.passed === false ? 'close-circle' : 'checkmark-done-circle'} size={52}
          color={r.passed === true ? '#FBBF24' : r.passed === false ? c.danger : c.info} />
        {r.quiz?.title ? <T v="h3" style={{ textAlign: 'center' }}>{r.quiz.title}</T> : null}
        {r.score != null ? (
          <>
            <T testID="results-score" style={{ fontSize: 48, lineHeight: 58, fontWeight: '800', color: scoreColor }}>{r.score}%</T>
            {r.maxPoints != null ? <T v="muted">{r.totalPoints ?? 0}/{r.maxPoints} {t('points')}</T> : null}
          </>
        ) : <T v="muted" style={{ textAlign: 'center' }}>{t('awaitingManualGrading')}</T>}
        {r.passed != null ? <Pill tone={r.passed ? 'success' : 'danger'} label={r.passed ? t('statusPassed') : t('statusNotPassed')} /> : null}
        {time ? <T v="small">{t('time')} {Math.floor(time / 60)}m {time % 60}s</T> : null}
        {manual ? <T v="small" style={{ textAlign: 'center' }}>{t('manualGradingNote')}</T> : null}
      </Card>

      {notAcceptedList.length ? (
        <Card testID="results-not-accepted" style={{ backgroundColor: c.warningBg, borderColor: 'transparent' }}>
          <Row gap={space.sm}>
            <Icon name="alert-circle-outline" size={20} color={c.warning} />
            <T style={{ flex: 1, fontWeight: '600' }} color={c.warning}>{t('mAnswersNotAccepted', { list: notAcceptedList.join(', ') })}</T>
          </Row>
        </Card>
      ) : null}

      {r.answers?.length ? (
        <>
          <T v="h3">{t('answerReview')}</T>
          {r.answers.map((a, i) => (
            <Card key={a.id} testID={`review-${i}`}>
              <Row style={{ justifyContent: 'space-between' }}>
                <T v="label">#{i + 1}</T>
                <Pill tone={a.isCorrect === true ? 'success' : a.isCorrect === false ? 'danger' : 'neutral'}
                  label={a.pointsEarned != null ? `${a.pointsEarned}/${a.question.points} ${t('pts')}` : t('pendingGrading')} />
              </Row>
              <Markdown>{a.question.question}</Markdown>
              <View style={{ gap: 4 }}>
                <T v="small">{t('yourAnswer')}</T>
                <T color={a.isCorrect === true ? c.success : a.isCorrect === false ? c.danger : c.text}>
                  {a.question.options?.length ? optionText(a, a.answer) : Array.isArray(a.answer) ? a.answer.join(', ') : String(a.answer ?? '')}
                </T>
              </View>
              {a.question.correctAnswer && a.isCorrect === false ? (
                <View style={{ gap: 4 }}>
                  <T v="small">{t('correctAnswer')}</T>
                  <T color={c.success}>{a.question.options?.length ? optionText(a, a.question.correctAnswer) : String(a.question.correctAnswer)}</T>
                </View>
              ) : null}
              {a.question.explanation ? <T v="muted">💡 {a.question.explanation}</T> : null}
            </Card>
          ))}
        </>
      ) : null}
      <Button title={t('backToQuizzes')} kind="secondary" icon="arrow-back" onPress={() => router.back()} />
    </Screen>
  );
}
