import { FlashList } from '@shopify/flash-list';
import { useQuery } from '@tanstack/react-query';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { Pressable, View } from 'react-native';
import { Button, Card, ErrorView, Icon, LoadingView, ProgressBar, Row, T } from '@/components/ui';
import { qk } from '@/hooks/queries';
import { useActivitySection } from '@/lib/activity';
import { useBuddyScreen } from '@/lib/buddy/BuddyProvider';
import { endpoints } from '@/lib/api';
import type { CourseDetail, CourseLesson } from '@/lib/api/types';
import { useI18n } from '@/lib/i18n';
import { radius, space, useTheme } from '@/lib/theme';

function Header({ course }: { course: CourseDetail }) {
  const { t, tField } = useI18n();
  const { c } = useTheme();
  const p = course.courseProgress;
  return (
    <View style={{ gap: space.md, paddingBottom: space.md }}>
      <T v="h2">{tField(course, 'title')}</T>
      {course.teachers?.length ? (
        <Row gap={6}>
          <Icon name="person-outline" size={16} color={c.textMuted} />
          <T v="muted">{course.teachers.map((x) => tField(x.teacher, 'name')).join(', ')}</T>
        </Row>
      ) : null}
      <Card>
        <Row style={{ justifyContent: 'space-between' }}>
          <T v="small">{t('courseProgress')}</T>
          <T v="h3">{p?.percentage ?? 0}%</T>
        </Row>
        <ProgressBar value={p?.percentage ?? 0} />
        {p?.open != null ? <T v="faint">{t('progressOfOpen', { done: p.completed ?? 0, open: p.open })}</T> : null}
      </Card>
      <Row gap={space.md}>
        <Button title={t('quizzes')} icon="help-circle-outline" kind="secondary" style={{ flex: 1 }} onPress={() => router.push(`/course/${course.id}/quizzes`)} testID="course-quizzes" />
        <Button title={t('assignments')} icon="clipboard-outline" kind="secondary" style={{ flex: 1 }} onPress={() => router.push(`/course/${course.id}/assignments`)} testID="course-assignments" />
      </Row>
      {course.noGroup ? (
        <NoGroupNotice />
      ) : (
        <T v="label" style={{ marginTop: space.sm }}>{t('lessonsAndMaterials')} · {t('lessonsOpenOf', { open: course.openLessons, total: course.lessons.length })}</T>
      )}
    </View>
  );
}

/** The student is not in a group of this course yet: nothing is open, so no locked list — a clear message. */
function NoGroupNotice() {
  const { t } = useI18n();
  const { c } = useTheme();
  return (
    <Card testID="course-no-group">
      <View style={{ alignItems: 'center', gap: space.sm, paddingVertical: space.md }}>
        <Icon name="people-outline" size={32} color={c.textMuted} />
        <T v="h3" style={{ textAlign: 'center' }}>{t('noGroupYetTitle')}</T>
        <T v="muted" style={{ textAlign: 'center' }}>{t('noGroupYet')}</T>
      </View>
    </Card>
  );
}

function LessonRow({ lesson, courseId }: { lesson: CourseLesson; courseId: string }) {
  const { t, tField } = useI18n();
  const { c } = useTheme();
  const status = lesson.locked ? 'locked' : lesson.progress.status;
  const icon = status === 'locked' ? 'lock-closed' : status === 'COMPLETED' ? 'checkmark-circle' : status === 'IN_PROGRESS' ? 'play-circle' : 'ellipse-outline';
  const color = status === 'locked' ? c.textFaint : status === 'COMPLETED' ? c.success : status === 'IN_PROGRESS' ? c.info : c.textMuted;
  return (
    <Pressable
      testID={`lesson-row-${lesson.id}`}
      disabled={lesson.locked}
      accessibilityRole="button"
      accessibilityState={{ disabled: lesson.locked }}
      onPress={() => router.push(`/course/${courseId}/lesson/${lesson.id}`)}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, marginBottom: space.sm,
        backgroundColor: c.surface, borderRadius: radius.md, opacity: lesson.locked ? 0.6 : pressed ? 0.8 : 1,
      })}
    >
      <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: c.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
        <T v="small" style={{ fontWeight: '800' }}>{lesson.number}</T>
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <T numberOfLines={2} style={{ fontWeight: '600' }}>{tField(lesson, 'title')}</T>
        {lesson.locked ? <T v="faint">{t('lessonLockedShort')}</T>
          : lesson.progress.status === 'COMPLETED' ? <T v="faint">{t('statusCompleted')}</T>
          : lesson.progress.status === 'IN_PROGRESS' ? <T v="faint">{t('statusInProgress')}</T> : null}
      </View>
      <Icon name={icon} size={22} color={color} />
    </Pressable>
  );
}

/** Course page: teacher, progress, lessons in the group's order (virtualized, 80+ lessons). */
export default function CourseScreen() {
  const { courseId } = useLocalSearchParams<{ courseId: string }>();
  useActivitySection('courses', courseId);
  useBuddyScreen({ section: 'course', courseId });
  const { tField } = useI18n();
  const { c } = useTheme();
  const q = useQuery({ queryKey: qk.course(courseId), queryFn: () => endpoints.course(courseId) });

  if (q.isPending) return <LoadingView />;
  if (q.isError && !q.data) return <ErrorView error={q.error} onRetry={() => q.refetch()} />;
  const course = q.data!;

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }} testID="course-screen">
      <Stack.Screen options={{ title: tField(course, 'title') }} />
      <FlashList
        data={course.noGroup ? [] : course.lessons}
        keyExtractor={(l) => l.id}
        renderItem={({ item }) => <LessonRow lesson={item} courseId={courseId} />}
        ListHeaderComponent={<Header course={course} />}
        contentContainerStyle={{ padding: space.lg, paddingBottom: 48 }}
        onRefresh={() => q.refetch()}
        refreshing={q.isRefetching}
      />
    </View>
  );
}
