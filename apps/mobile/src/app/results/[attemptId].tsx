import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Celebration } from '@/components/Celebration';
import { Markdown } from '@/components/Markdown';
import { AnswerStrip, AttemptHistoryChart, ScoreRing, StatTile } from '@/components/QuizResultVisuals';
import { Button, Card, ErrorView, Icon, LoadingView, Pill, Row, Screen, T } from '@/components/ui';
import { qk } from '@/hooks/queries';
import { endpoints } from '@/lib/api';
import { useBuddy, useBuddyScreen } from '@/lib/buddy/BuddyProvider';
import type { QuizResult, ReviewAnswer } from '@/lib/api/types';
import { useI18n } from '@/lib/i18n';
import { answerStats, formatDuration, historyPoints, scoreTier, takeFreshResult } from '@/lib/quizVisual';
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

  const r = q.data;
  const buddy = useBuddy();
  useBuddyScreen({ section: 'results', courseId: r?.quiz?.courseId });
  // quizId: top level on GET results (the attempt is spread), nested on the POST complete response
  const quizId = r?.quizId ?? r?.attempt?.quizId;
  const history = useQuery({
    queryKey: qk.quizAttempts(quizId ?? ''),
    queryFn: () => endpoints.quizAttempts(quizId!),
    enabled: !!quizId,
    retry: false,
  });

  // Confetti once, only for a pass that was completed just now on this phone (not from history / links)
  const [celebrate, setCelebrate] = useState(false);
  useEffect(() => {
    if (!r) return;
    if (!takeFreshResult(attemptId)) return;
    // the buddy reacts only to an attempt finished just now (a fail / a top score), never to history
    buddy.quizResult({ attemptId, quizId: r.quizId ?? r.attempt?.quizId, courseId: r.quiz?.courseId, title: r.quiz?.title, score: r.score, passed: r.passed });
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot celebration after a fresh pass
    if (r.passed === true) setCelebrate(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per result
  }, [r, attemptId]);

  if (q.isPending) return <LoadingView />;
  if (q.isError && !r) return <ErrorView error={q.error} onRetry={() => q.refetch()} />;
  if (!r) return <LoadingView />;
  const manual = r.hasManualGrading ?? (r.score == null);
  const time = r.timeSpentSec ?? null;
  const passing = history.data?.quiz.passingScore ?? r.quiz?.passingScore ?? null;
  const tier = scoreTier(r.score, r.passed, passing);
  const passed = tier?.key === 'top' || tier?.key === 'pass';
  const scoreColor = r.score == null ? c.textMuted : passed ? c.success : r.score >= 50 ? c.warning : c.danger;
  const stats = answerStats(r.answers);
  const points = historyPoints(history.data?.attempts, attemptId);

  return (
    <Screen testID="results-screen">
      <Card style={{ alignItems: 'center', gap: space.md }}>
        {r.quiz?.title ? <T v="h3" style={{ textAlign: 'center' }}>{r.quiz.title}</T> : null}
        {r.score != null ? (
          <>
            <ScoreRing score={r.score} color={scoreColor} />
            {tier ? (
              <View testID={`results-tier-${tier.key}`} style={{ alignItems: 'center', gap: 2 }}>
                <T style={{ fontSize: 40, lineHeight: 48 }} accessibilityElementsHidden importantForAccessibility="no">{tier.emoji}</T>
                <T v="h3" style={{ textAlign: 'center' }}>{t(tier.textKey)}</T>
              </View>
            ) : null}
          </>
        ) : (
          <>
            <Icon name="hourglass-outline" size={48} color={c.info} />
            <T v="muted" style={{ textAlign: 'center' }}>{t('awaitingManualGrading')}</T>
          </>
        )}
        {r.passed != null ? <Pill tone={r.passed ? 'success' : 'danger'} label={r.passed ? t('statusPassed') : t('statusNotPassed')} /> : null}
        {manual ? <T v="small" style={{ textAlign: 'center' }}>{t('manualGradingNote')}</T> : null}
      </Card>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {stats.total ? <StatTile testID="results-correct" icon="checkmark-circle" color={c.success} value={String(stats.correct)} label={t('mQzCorrect')} /> : null}
        {stats.total ? <StatTile testID="results-wrong" icon="close-circle" color={c.danger} value={String(stats.wrong)} label={t('mQzWrong')} /> : null}
        {formatDuration(time) ? <StatTile icon="time-outline" color={c.info} value={formatDuration(time)!} label={t('mQzTime')} /> : null}
        {r.maxPoints != null ? <StatTile icon="star" color={c.warning} value={`${r.totalPoints ?? 0}/${r.maxPoints}`} label={t('mQzPoints')} /> : null}
      </View>

      {stats.total ? (
        <Card>
          <T v="label">{t('mQzByQuestion')}</T>
          <AnswerStrip items={r.answers ?? []} />
        </Card>
      ) : null}

      {points.length >= 2 ? (
        <Card>
          <T v="label">{t('mQzHistory')}</T>
          <AttemptHistoryChart points={points} passing={passing} />
        </Card>
      ) : null}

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
      <Celebration visible={celebrate} data={null} title={t('mQzPassedTitle')} message={tier ? t(tier.textKey) : undefined}
        onClose={() => setCelebrate(false)} />
    </Screen>
  );
}
