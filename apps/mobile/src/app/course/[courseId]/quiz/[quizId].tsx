import NetInfo from '@react-native-community/netinfo';
import { useQueryClient } from '@tanstack/react-query';
import { Stack, router, useLocalSearchParams, useNavigation, usePreventRemove, type NavigationAction } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, View } from 'react-native';
import { Markdown } from '@/components/Markdown';
import { Button, ErrorView, Icon, LoadingView, Row, T } from '@/components/ui';
import { qk } from '@/hooks/queries';
import { useActivitySection } from '@/lib/activity';
import { api, endpoints } from '@/lib/api';
import { isApiError } from '@/lib/api/errors';
import type { QuizQuestion, StartQuizData } from '@/lib/api/types';
import { useI18n } from '@/lib/i18n';
import { AnswerBuffer, formatClock, remainingSeconds, unansweredNumbers, type AnswerValue, type SendResult } from '@/lib/quizBuffer';
import { font, radius, space, useTheme } from '@/lib/theme';

const buffer = new AnswerBuffer();

async function sendAnswer(attemptId: string, questionId: string, answer: AnswerValue): Promise<SendResult> {
  try {
    await endpoints.answerQuestion(attemptId, questionId, answer);
    return 'ok';
  } catch (e) {
    if (__DEV__) console.warn('[quiz] answer not sent', isApiError(e) ? `${e.status} ${e.code} ${e.message}` : String(e));
    if (isApiError(e) && (e.isNetwork || e.status >= 500 || e.status === 429)) return 'retry';
    return 'drop'; // attempt closed / time over / invalid question: nothing to resend
  }
}

function Option({ selected, multi, text, onPress, testID }: { selected: boolean; multi: boolean; text: string; onPress: () => void; testID?: string }) {
  const { c } = useTheme();
  return (
    <Pressable testID={testID} onPress={onPress} accessibilityRole={multi ? 'checkbox' : 'radio'} accessibilityState={{ checked: selected }}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.md,
        backgroundColor: selected ? c.infoBg : c.surface, borderWidth: 1.5, borderColor: selected ? c.info : c.border, opacity: pressed ? 0.85 : 1,
      })}>
      <Icon name={multi ? (selected ? 'checkbox' : 'square-outline') : (selected ? 'radio-button-on' : 'radio-button-off')} size={22} color={selected ? c.info : c.textFaint} />
      <View style={{ flex: 1 }}><Markdown>{text}</Markdown></View>
    </Pressable>
  );
}

export default function QuizTakeScreen() {
  const { courseId, quizId } = useLocalSearchParams<{ courseId: string; quizId: string }>();
  useActivitySection('quizzes', courseId);
  const { t } = useI18n();
  const { c } = useTheme();
  const qc = useQueryClient();

  const [data, setData] = useState<StartQuizData | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [idx, setIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, AnswerValue>>({});
  const [left, setLeft] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [pending, setPending] = useState(0);
  const finished = useRef(false);
  const [leaving, setLeaving] = useState<{ route?: string; action?: NavigationAction } | null>(null);
  const textTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const attemptId = data?.attempt.id;

  const start = useCallback(async () => {
    setError(null);
    try {
      const d = await endpoints.startQuiz(courseId, quizId);
      const server: Record<string, AnswerValue> = {};
      for (const a of d.attempt.answers ?? []) server[a.questionId] = Array.isArray(a.answer) ? a.answer : [String(a.answer)];
      // answers given offline win over what the server has
      setAnswers({ ...server, ...buffer.answers(d.attempt.id) });
      setData(d);
      setLeft(remainingSeconds(d.attempt.startedAt, d.timeLimit, Date.now(), api.clockSkewMs));
      qc.invalidateQueries({ queryKey: qk.quizzes(courseId) });
    } catch (e) {
      setError(e);
    }
  }, [courseId, quizId, qc]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- starts/resumes the attempt on mount (network call)
  useEffect(() => { start(); }, [start]);

  const flush = useCallback(async () => {
    if (!attemptId) return 0;
    const n = await buffer.flush((a) => sendAnswer(a.attemptId, a.questionId, a.answer), attemptId);
    setPending(n);
    return n;
  }, [attemptId]);

  // resend buffered answers when the connection comes back
  useEffect(() => {
    if (!attemptId) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sends queued answers (network call)
    flush();
    return NetInfo.addEventListener((s) => { if (s.isConnected) flush(); });
  }, [attemptId, flush]);

  const submit = useCallback(async (auto = false) => {
    if (!attemptId || finished.current) return;
    setSubmitting(true);
    try {
      const still = await flush();
      if (still > 0 && !auto) {
        Alert.alert(t('mOfflineTitle'), t('mQuizSavedOffline'));
        return;
      }
      const result = await endpoints.completeQuiz(attemptId);
      finished.current = true;
      buffer.clear(attemptId);
      qc.setQueryData(qk.results(attemptId), result);
      qc.invalidateQueries({ queryKey: qk.quizzes(courseId) });
      qc.invalidateQueries({ queryKey: qk.grades });
      qc.invalidateQueries({ queryKey: qk.habit });
      setLeaving({ route: `/results/${attemptId}` });
    } catch (e) {
      if (isApiError(e) && e.status === 404) {
        // already completed (e.g. timed out on the server): show the result
        finished.current = true;
        buffer.clear(attemptId);
        setLeaving({ route: `/results/${attemptId}` });
      } else {
        Alert.alert(isApiError(e) && e.isNetwork ? t('mOfflineTitle') : t('somethingWentWrong'), isApiError(e) && e.isNetwork ? t('mQuizSavedOffline') : t('mTryAgainLater'));
      }
    } finally {
      setSubmitting(false);
    }
  }, [attemptId, flush, qc, courseId, t]);

  // server-driven timer (startedAt from the server, device clock corrected by the Date header)
  useEffect(() => {
    if (!data?.timeLimit) return;
    const id = setInterval(() => {
      const s = remainingSeconds(data.attempt.startedAt, data.timeLimit, Date.now(), api.clockSkewMs);
      setLeft(s);
      if (s === 0) { clearInterval(id); submit(true); }
    }, 1000);
    return () => clearInterval(id);
  }, [data, submit]);

  // Leaving an attempt asks for confirmation. Navigation away happens only after the guard is
  // switched off (state), otherwise the router would re-enter the guard in a loop.
  const navigation = useNavigation();
  usePreventRemove(!!data && !leaving, ({ data: ev }) => {
    Alert.alert(t('mLeaveQuizTitle'), data?.timeLimit ? t('mLeaveQuizTimed') : t('mLeaveQuizText'), [
      { text: t('cancel'), style: 'cancel' },
      { text: t('mLeave'), style: 'destructive', onPress: () => setLeaving({ action: ev.action }) },
    ]);
  });
  useEffect(() => {
    if (!leaving) return;
    if (leaving.route) router.replace(leaving.route as never);
    else if (leaving.action) navigation.dispatch(leaving.action);
  }, [leaving, navigation]);

  const setAnswer = useCallback((q: QuizQuestion, value: AnswerValue, debounce = false) => {
    if (!attemptId) return;
    setAnswers((prev) => ({ ...prev, [q.id]: value }));
    const save = () => {
      buffer.record(attemptId, q.id, value);
      flush();
    };
    if (debounce) {
      clearTimeout(textTimers.current[q.id]);
      textTimers.current[q.id] = setTimeout(save, 700);
    } else save();
  }, [attemptId, flush]);

  const questions = useMemo(() => data?.questions ?? [], [data]);
  const missing = useMemo(() => unansweredNumbers(questions.map((q) => q.id), answers), [questions, answers]);

  if (error) {
    const msg = isApiError(error) && error.status === 400 ? error.message : null;
    return msg ? (
      <View style={{ flex: 1, backgroundColor: c.bg, alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.md }}>
        <Icon name="information-circle-outline" size={44} color={c.textFaint} />
        <T v="h3" style={{ textAlign: 'center' }}>{/Maximum attempts/i.test(msg) ? t('noAttemptsLeft') : msg}</T>
        <Button title={t('back')} kind="secondary" onPress={() => router.back()} />
      </View>
    ) : <ErrorView error={error} onRetry={start} />;
  }
  if (!data) return <LoadingView />;
  const q = questions[idx];
  const value = answers[q.id] ?? [];
  const lowTime = left != null && left <= 60;

  const confirmSubmit = () => {
    if (missing.length) {
      Alert.alert(t('mUnansweredTitle'), t('mUnansweredText', { list: missing.join(', ') }), [
        { text: t('mKeepAnswering'), style: 'cancel', onPress: () => setIdx(missing[0] - 1) },
        { text: t('submitQuiz'), style: 'destructive', onPress: () => submit() },
      ]);
    } else {
      Alert.alert(t('submitQuiz'), t('mSubmitQuizConfirm'), [
        { text: t('cancel'), style: 'cancel' },
        { text: t('submitQuiz'), onPress: () => submit() },
      ]);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <Stack.Screen options={{
        title: `${idx + 1} / ${questions.length}`,
        headerRight: () => left != null ? (
          <Row gap={4} style={{ paddingHorizontal: 8 }}>
            <Icon name="time-outline" size={16} color={lowTime ? c.danger : c.text} />
            <T testID="quiz-timer" style={{ fontVariant: ['tabular-nums'], fontWeight: '700', color: lowTime ? c.danger : c.text }}>{formatClock(left)}</T>
          </Row>
        ) : null,
      }} />
      {pending > 0 ? (
        <View testID="quiz-pending" style={{ backgroundColor: c.warningBg, padding: space.sm, alignItems: 'center' }}>
          <T v="small" color={c.warning}>{t('mAnswersPending', { n: pending })}</T>
        </View>
      ) : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6, padding: space.md }}>
        {questions.map((qq, i) => {
          const answered = !missing.includes(i + 1);
          const cur = i === idx;
          return (
            <Pressable key={qq.id} testID={`quiz-nav-${i + 1}`} onPress={() => setIdx(i)}
              style={{ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: cur ? c.primary : answered ? c.successBg : c.surface, borderWidth: 1, borderColor: cur ? c.primary : c.border }}>
              <T v="small" color={cur ? c.onPrimary : answered ? c.success : c.textMuted} style={{ fontWeight: '700' }}>{i + 1}</T>
            </Pressable>
          );
        })}
      </ScrollView>
      <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.md, paddingBottom: 140 }} keyboardShouldPersistTaps="handled">
        <T v="faint">{q.points} {t('points')}{q.type === 'MULTIPLE_SELECT' ? ` · ${t('selectAllApply')}` : ''}</T>
        <Markdown>{q.question}</Markdown>
        {(q.type === 'MULTIPLE_CHOICE' || q.type === 'TRUE_FALSE' || q.type === 'MULTIPLE_SELECT') && q.options ? (
          <View style={{ gap: space.sm }}>
            {q.options.map((o, oi) => {
              const multi = q.type === 'MULTIPLE_SELECT';
              const selected = value.includes(o.id);
              return (
                <Option key={o.id} testID={`quiz-option-${oi}`} multi={multi} selected={selected} text={o.text}
                  onPress={() => setAnswer(q, multi ? (selected ? value.filter((x) => x !== o.id) : [...value, o.id]) : [o.id])} />
              );
            })}
          </View>
        ) : (
          <TextInput
            testID="quiz-text-answer"
            multiline
            value={value[0] ?? ''}
            onChangeText={(txt) => setAnswer(q, [txt], true)}
            placeholder={q.type === 'CODE' ? t('writeCodeHere') : t('typeAnswerHere')}
            placeholderTextColor={c.textFaint}
            autoCapitalize={q.type === 'CODE' ? 'none' : 'sentences'}
            autoCorrect={q.type !== 'CODE'}
            style={{
              minHeight: 160, backgroundColor: c.surface, color: c.text, borderRadius: radius.md, padding: space.md, borderWidth: 1, borderColor: c.border,
              textAlignVertical: 'top', fontSize: font.md, fontFamily: q.type === 'CODE' ? Platform.select({ ios: 'Menlo', default: 'monospace' }) : undefined,
            }}
          />
        )}
      </ScrollView>
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: space.lg, paddingBottom: space.xl, backgroundColor: c.surface, borderTopWidth: 1, borderTopColor: c.border, gap: space.sm }}>
        <Row gap={space.md}>
          <Button small kind="secondary" icon="chevron-back" title={t('previous')} disabled={idx === 0} onPress={() => setIdx((i) => Math.max(0, i - 1))} style={{ flex: 1 }} />
          {idx < questions.length - 1 ? (
            <Button small testID="quiz-next" icon="chevron-forward" title={t('next')} onPress={() => setIdx((i) => i + 1)} style={{ flex: 1 }} />
          ) : (
            <Button small testID="quiz-submit" icon="send" title={t('submitQuiz')} loading={submitting} onPress={confirmSubmit} style={{ flex: 1 }} />
          )}
        </Row>
        <T v="faint" style={{ textAlign: 'center' }}>{questions.length - missing.length}/{questions.length} {t('answered')}</T>
      </View>
    </KeyboardAvoidingView>
  );
}
