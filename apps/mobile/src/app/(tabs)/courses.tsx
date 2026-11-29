import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { Card, EmptyView, ErrorView, LoadingView, Pill, ProgressBar, Row, Screen, Segmented, T } from '@/components/ui';
import { useCourses } from '@/hooks/queries';
import { useActivitySection } from '@/lib/activity';
import { useI18n } from '@/lib/i18n';
import { courseLevelLabel, enrollmentStatusLabel } from '@/lib/labels';
import { radius, space } from '@/lib/theme';

type Filter = 'all' | 'active' | 'completed';

/** Only the student's own courses (GET /api/student/courses), filter All / Active / Completed. */
export default function CoursesScreen() {
  useActivitySection('courses');
  const { t, tField } = useI18n();
  const courses = useCourses();
  const [filter, setFilter] = useState<Filter>('all');

  const items = useMemo(() => (courses.data ?? []).filter((e) =>
    filter === 'all' ? true : filter === 'active' ? e.status === 'ACTIVE' : e.status === 'COMPLETED' || (e.progress?.percentage ?? 0) >= 100,
  ), [courses.data, filter]);

  if (courses.isPending) return <LoadingView />;
  if (courses.isError && !courses.data) return <ErrorView error={courses.error} onRetry={() => courses.refetch()} />;

  return (
    <Screen refreshing={courses.isRefetching} onRefresh={() => courses.refetch()} testID="courses-screen">
      <Segmented
        testID="courses-filter"
        value={filter}
        onChange={setFilter}
        options={[
          { key: 'all', label: t('all') },
          { key: 'active', label: t('statusActive') },
          { key: 'completed', label: t('statusCompleted') },
        ]}
      />
      {items.length === 0 ? (
        <EmptyView icon="book-outline" title={t('noCoursesFound')} text={t('notEnrolledYet')} />
      ) : items.map((e) => (
        <Card key={e.course.id} onPress={() => router.push(`/course/${e.course.id}`)} testID={`course-${e.course.id}`} style={{ padding: 0, overflow: 'hidden' }}>
          {e.course.image ? <Image source={{ uri: e.course.image }} style={{ width: '100%', height: 120 }} contentFit="cover" /> : null}
          <View style={{ padding: space.lg, gap: space.sm }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Pill label={enrollmentStatusLabel(e.status, t)} tone={e.status === 'ACTIVE' ? 'info' : e.status === 'COMPLETED' ? 'success' : 'neutral'} />
              {courseLevelLabel(e.course.level, t) ? <T v="faint">{courseLevelLabel(e.course.level, t)}</T> : null}
            </Row>
            <T v="h3">{tField(e.course, 'title')}</T>
            {e.nextLesson ? <T v="small" numberOfLines={1}>{t('nextLessonLabel')}: {tField(e.nextLesson, 'title')}</T>
              : e.openLessons === 0 ? <T v="small">🔒 {t('noOpenLessonsYet')}</T> : null}
            <Row style={{ justifyContent: 'space-between' }}>
              <T v="small">{t('progress')}</T>
              <T v="small" style={{ fontWeight: '700' }}>{e.progress?.percentage ?? 0}%</T>
            </Row>
            <View style={{ borderRadius: radius.pill, overflow: 'hidden' }}><ProgressBar value={e.progress?.percentage ?? 0} /></View>
          </View>
        </Card>
      ))}
    </Screen>
  );
}
