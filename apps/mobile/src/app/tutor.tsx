/**
 * AI tutor chat (the robot's chat). Same student API as the website's
 * /lms/student/courses/[courseId]/ai-tutor page: check → history → streamed chat, "clear chat".
 * Context from the buddy: courseId, lessonId (lesson materials go into the tutor's prompt),
 * assignmentId (homework-help mode) and a ready-made first question the student can edit.
 * Courses where the tutor is off (or features.aiTutor = false) get non-AI help instead.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Robot } from '@/components/buddy/Robot';
import { Markdown } from '@/components/Markdown';
import { Button, Card, EmptyView, ErrorView, Icon, LoadingView, Pill, Screen, T } from '@/components/ui';
import { qk, useCourses } from '@/hooks/queries';
import { useActivitySection } from '@/lib/activity';
import { endpoints } from '@/lib/api';
import type { TutorMessage } from '@/lib/api/types';
import { useFeatures } from '@/lib/appConfig';
import { useBuddyScreen } from '@/lib/buddy/BuddyProvider';
import { sendTutorMessage, type TutorFailure } from '@/lib/buddy/tutorChat';
import { useI18n } from '@/lib/i18n';
import { font, radius, space, useTheme } from '@/lib/theme';

type Params = { courseId?: string; lessonId?: string; assignmentId?: string; prefill?: string };

const FAILURE_TEXT: Record<TutorFailure, string> = {
  disabled: 'mTutorOffTitle', locked: 'mTutorErrLocked', notEnrolled: 'mNotFound', rate: 'mTutorErrRate',
  offline: 'mTutorErrOffline', tooLong: 'mTutorErrTooLong', error: 'mTutorErr',
};

export default function TutorScreen() {
  const p = useLocalSearchParams<Params>();
  const { t, tField } = useI18n();
  const courses = useCourses();
  const active = useMemo(() => (courses.data ?? []).filter((e) => e.status === 'ACTIVE'), [courses.data]);
  const [picked, setPicked] = useState<string | null>(p.courseId || null);
  const courseId = picked ?? (active.length === 1 ? active[0].course.id : null);
  useBuddyScreen({ section: 'chat', courseId: courseId ?? undefined });

  if (!courseId) {
    if (courses.isPending) return <LoadingView />;
    if (courses.isError && !courses.data) return <ErrorView error={courses.error} onRetry={() => courses.refetch()} />;
    return (
      <Screen testID="tutor-pick-course">
        <Stack.Screen options={{ title: t('aiTutor') }} />
        {active.length === 0 ? <EmptyView icon="book-outline" title={t('mTutorNoCourses')} /> : (
          <>
            <T v="h3">{t('mTutorPickCourse')}</T>
            {active.map((e) => (
              <Card key={e.course.id} onPress={() => setPicked(e.course.id)} testID={`tutor-course-${e.course.id}`} accessibilityLabel={tField(e.course, 'title')}>
                <T style={{ fontWeight: '700' }}>{tField(e.course, 'title')}</T>
              </Card>
            ))}
          </>
        )}
      </Screen>
    );
  }

  // lesson / assignment context belongs to the course it came with
  const own = courseId === p.courseId;
  return (
    <TutorForCourse
      key={courseId}
      courseId={courseId}
      lessonId={own ? p.lessonId : undefined}
      assignmentId={own ? p.assignmentId : undefined}
      prefill={own ? p.prefill : undefined}
      onChangeCourse={active.length > 1 ? () => setPicked(null) : undefined}
    />
  );
}

function TutorForCourse(props: { courseId: string; lessonId?: string; assignmentId?: string; prefill?: string; onChangeCourse?: () => void }) {
  const { courseId } = props;
  const { t } = useI18n();
  const features = useFeatures();
  useActivitySection('ai-tutor', courseId, props.lessonId);
  const check = useQuery({
    queryKey: ['tutor', 'check', courseId],
    queryFn: () => endpoints.tutorCheck(courseId),
    enabled: features.aiTutor,
    staleTime: 5 * 60_000,
  });

  if (!features.aiTutor) return <NoAiHelp {...props} />;
  if (check.isPending) return <><Stack.Screen options={{ title: t('aiTutor') }} /><LoadingView /></>;
  if (check.isError && check.data === undefined) return <><Stack.Screen options={{ title: t('aiTutor') }} /><ErrorView error={check.error} onRetry={() => check.refetch()} /></>;
  if (!check.data) return <NoAiHelp {...props} />;
  return <Chat {...props} />;
}

/** Help without the AI: open the lesson / assignment / course, and who the teacher is. */
function NoAiHelp({ courseId, lessonId, assignmentId, onChangeCourse }: { courseId: string; lessonId?: string; assignmentId?: string; onChangeCourse?: () => void }) {
  const { t, tField } = useI18n();
  const { c } = useTheme();
  const course = useQuery({ queryKey: qk.course(courseId), queryFn: () => endpoints.course(courseId), staleTime: 5 * 60_000 });
  const names = (course.data?.teachers ?? []).map((x) => tField(x.teacher, 'name')).filter((n) => n && n !== '—').join(', ');
  return (
    <Screen testID="tutor-no-ai">
      <Stack.Screen options={{ title: t('aiTutor') }} />
      <View style={{ alignItems: 'center', gap: space.sm }}>
        <Robot size={72} />
        <T v="h3" style={{ textAlign: 'center' }}>{t('mTutorOffTitle')}</T>
        {course.data ? <T v="muted" style={{ textAlign: 'center' }}>{tField(course.data, 'title')}</T> : null}
      </View>
      <T v="muted">{t('mTutorOffText')}</T>
      {lessonId ? <Button icon="book-outline" title={t('mTutorOpenLesson')} onPress={() => router.replace(`/course/${courseId}/lesson/${lessonId}`)} /> : null}
      {assignmentId ? <Button icon="clipboard-outline" title={t('mTutorOpenAssignment')} onPress={() => router.replace(`/assignment/${assignmentId}?courseId=${courseId}`)} /> : null}
      <Button kind="secondary" icon="albums-outline" title={t('mTutorOpenCourse')} onPress={() => router.replace(`/course/${courseId}`)} testID="tutor-open-course" />
      <Button kind="secondary" icon="clipboard-outline" title={t('mTutorOpenAssignments')} onPress={() => router.replace(`/course/${courseId}/assignments`)} />
      <Card style={{ flexDirection: 'row', gap: space.md, alignItems: 'flex-start' }}>
        <Icon name="person-outline" size={20} color={c.accent} />
        <T v="muted" style={{ flex: 1 }}>{names ? t('mTutorAskTeacher', { names }) : t('mTutorAskTeacherNoName')}</T>
      </Card>
      {onChangeCourse ? <Button kind="ghost" title={t('mTutorChangeCourse')} onPress={onChangeCourse} /> : null}
    </Screen>
  );
}

function MessageBubble({ m, streaming }: { m: TutorMessage; streaming?: boolean }) {
  const { c } = useTheme();
  const { t } = useI18n();
  const mine = m.role === 'user';
  return (
    <View accessible accessibilityLabel={`${mine ? t('mTutorYou') : t('aiTutor')}: ${m.content}`}
      style={{
        alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '88%', borderRadius: radius.lg, padding: space.md,
        backgroundColor: mine ? c.primary : c.surface, borderWidth: mine ? 0 : 1, borderColor: c.border,
        borderBottomRightRadius: mine ? 4 : radius.lg, borderBottomLeftRadius: mine ? radius.lg : 4,
      }}>
      {mine ? <T color={c.onPrimary}>{m.content}</T>
        : m.content ? <Markdown>{m.content}</Markdown>
        : <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
            <ActivityIndicator size="small" color={c.textMuted} />
            <T v="muted">{t('thinking')}</T>
          </View>}
      {streaming && m.content ? <View style={{ width: 8, height: 14, backgroundColor: c.textMuted, marginTop: 4, opacity: 0.6 }} /> : null}
    </View>
  );
}

function Chat({ courseId, lessonId, assignmentId, prefill, onChangeCourse }: { courseId: string; lessonId?: string; assignmentId?: string; prefill?: string; onChangeCourse?: () => void }) {
  const { t, tField, locale } = useI18n();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const history = useQuery({ queryKey: ['tutor', 'history', courseId], queryFn: () => endpoints.tutorHistory(courseId), staleTime: 0 });
  const course = useQuery({ queryKey: qk.course(courseId), queryFn: () => endpoints.course(courseId), staleTime: 5 * 60_000 });
  const [messages, setMessages] = useState<TutorMessage[] | null>(null);
  const [input, setInput] = useState(prefill ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const scroll = useRef<ScrollViewInstance>(null);

  if (messages === null && history.data) setMessages(history.data.messages ?? []);
  useEffect(() => () => abort.current?.abort(), []);

  const list = messages ?? [];
  const send = async () => {
    const text = input.trim();
    if (!text || busy) return;
    setError(null);
    setInput('');
    setBusy(true);
    const base = [...list, { role: 'user' as const, content: text }];
    setMessages([...base, { role: 'assistant', content: '' }]);
    const ctrl = new AbortController();
    abort.current = ctrl;
    const r = await sendTutorMessage(courseId, { message: text, lessonId, assignmentId, uiLocale: locale }, (full) => {
      setMessages([...base, { role: 'assistant', content: full }]);
    }, ctrl.signal);
    abort.current = null;
    setBusy(false);
    if (ctrl.signal.aborted) return;
    if (r.failure) {
      if (r.text) setMessages([...base, { role: 'assistant', content: r.text }]);
      else {
        // nothing answered: take the question back into the input
        setMessages(list);
        setInput(text);
      }
      setError(t(FAILURE_TEXT[r.failure]));
    } else {
      setMessages([...base, { role: 'assistant', content: r.text }]);
      qc.invalidateQueries({ queryKey: qk.habit });
    }
  };

  const stop = () => abort.current?.abort();

  const clear = () => Alert.alert(t('clearChat'), t('mTutorClearConfirm'), [
    { text: t('cancel'), style: 'cancel' },
    {
      text: t('clearChat'), style: 'destructive', onPress: async () => {
        try {
          await endpoints.tutorClear(courseId);
          setMessages([]);
          qc.invalidateQueries({ queryKey: ['tutor', 'history', courseId] });
        } catch {
          Alert.alert(t('somethingWentWrong'), t('mTryAgainLater'));
        }
      },
    },
  ]);

  const mode = assignmentId ? t('homeworkHelpMode') : lessonId ? t('lessonContext') : t('courseAssistant');
  const header = (
    <Stack.Screen options={{
      title: t('aiTutor'),
      headerRight: list.length && !busy ? () => (
        <Pressable onPress={clear} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('clearChat')} testID="tutor-clear">
          <Icon name="trash-outline" size={20} color={c.textMuted} />
        </Pressable>
      ) : undefined,
    }} />
  );

  if (history.isPending && messages === null) return <>{header}<LoadingView /></>;
  if (history.isError && messages === null) return <>{header}<ErrorView error={history.error} onRetry={() => history.refetch()} /></>;

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      {header}
      <ScrollView
        ref={scroll}
        testID="tutor-chat"
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: space.lg, gap: space.md }}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}
      >
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm }}>
          <Pill icon={assignmentId ? 'clipboard-outline' : lessonId ? 'book-outline' : 'school-outline'} tone="info" label={mode} />
          {course.data ? <T v="small" numberOfLines={1} style={{ flexShrink: 1 }}>{tField(course.data, 'title')}</T> : null}
          {onChangeCourse ? <Pressable onPress={onChangeCourse} hitSlop={8} accessibilityRole="button"><T v="small" color={c.accent} style={{ fontWeight: '700' }}>{t('mTutorChangeCourse')}</T></Pressable> : null}
        </View>
        {list.length === 0 ? (
          <View style={{ alignItems: 'center', gap: space.sm, paddingVertical: space.xl }}>
            <Robot size={72} />
            <T v="muted" style={{ textAlign: 'center', maxWidth: 320 }}>{t('mTutorEmpty')}</T>
          </View>
        ) : list.map((m, i) => <MessageBubble key={i} m={m} streaming={busy && i === list.length - 1} />)}
        {error ? (
          <View testID="tutor-error" accessibilityLiveRegion="polite" style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center', backgroundColor: c.dangerBg, borderRadius: radius.md, padding: space.md }}>
            <Icon name="alert-circle-outline" size={18} color={c.danger} />
            <T style={{ flex: 1 }} color={c.danger}>{error}</T>
          </View>
        ) : null}
      </ScrollView>
      <View style={{ paddingHorizontal: space.md, paddingTop: space.sm, paddingBottom: Math.max(insets.bottom, space.sm), borderTopWidth: 1, borderTopColor: c.border, backgroundColor: c.surface, gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: space.sm }}>
          <TextInput
            testID="tutor-input"
            value={input}
            onChangeText={setInput}
            placeholder={assignmentId ? t('describeStuckOn') : t('askQuestion')}
            placeholderTextColor={c.textFaint}
            multiline
            maxLength={4000}
            accessibilityLabel={t('askQuestion')}
            style={{
              flex: 1, maxHeight: 140, minHeight: 44, color: c.text, fontSize: font.md, backgroundColor: c.surfaceAlt, borderRadius: radius.md,
              paddingHorizontal: space.md, paddingTop: 12, paddingBottom: 12, borderWidth: 1, borderColor: c.border,
            }}
          />
          {busy ? (
            <Pressable onPress={stop} accessibilityRole="button" accessibilityLabel={t('mTutorStop')} testID="tutor-stop"
              style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: c.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="stop" size={18} color={c.text} />
            </Pressable>
          ) : (
            <Pressable onPress={send} disabled={!input.trim()} accessibilityRole="button" accessibilityLabel={t('mTutorSend')} accessibilityState={{ disabled: !input.trim() }} testID="tutor-send"
              style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: c.primary, opacity: input.trim() ? 1 : 0.5, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="arrow-up" size={20} color={c.onPrimary} />
            </Pressable>
          )}
        </View>
        <T v="faint" style={{ textAlign: 'center' }}>{t('mTutorAiNote')}</T>
      </View>
    </KeyboardAvoidingView>
  );
}
