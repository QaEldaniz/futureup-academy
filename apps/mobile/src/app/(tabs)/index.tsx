import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useEffect, useMemo } from 'react';
import { View } from 'react-native';
import { WelcomeBanner } from '@/components/buddy/WelcomeBanner';
import { HabitCard } from '@/components/HabitCard';
import { Button, Card, EmptyView, ErrorView, Icon, LoadingView, Pill, ProgressBar, Row, Screen, SectionTitle, T } from '@/components/ui';
import { useCourses, useHabit, useMyAssignments } from '@/hooks/queries';
import { useActivitySection } from '@/lib/activity';
import { useBuddyScreen } from '@/lib/buddy/BuddyProvider';
import { useFeatures } from '@/lib/appConfig';
import type { Enrollment, StudentAssignment } from '@/lib/api/types';
import { formatDate, useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { radius, space, useTheme } from '@/lib/theme';
import { updateWidget } from '@/lib/widget';
import { clearWidget } from '@/lib/widgetBridge';

function nextAssignment(items: StudentAssignment[] | undefined): StudentAssignment | null {
  const pending = (items ?? []).filter((a) => ['NOT_SUBMITTED', 'RETURNED'].includes(a.submission?.status ?? 'NOT_SUBMITTED'));
  pending.sort((a, b) => (a.dueDate ? Date.parse(a.dueDate) : Infinity) - (b.dueDate ? Date.parse(b.dueDate) : Infinity));
  return pending[0] ?? null;
}

export default function Dashboard() {
  useActivitySection('dashboard');
  useBuddyScreen({ section: 'dashboard' });
  const { t, tField, dateLocale } = useI18n();
  const { c } = useTheme();
  const { user } = useSession();
  const courses = useCourses();
  const habit = useHabit();
  const assignments = useMyAssignments();
  const features = useFeatures();
  const habitData = features.habit ? habit.data ?? null : null;

  const active = useMemo(() => (courses.data ?? []).filter((e) => e.status === 'ACTIVE'), [courses.data]);
  const overall = active.length ? Math.round(active.reduce((s, e) => s + (e.progress?.percentage ?? 0), 0) / active.length) : 0;
  const resume: Enrollment | undefined = active.find((e) => e.nextLesson) ?? active[0];
  const next = nextAssignment(assignments.data);

  useEffect(() => {
    if (!features.widget) { clearWidget(); return; }
    if (!courses.data) return;
    updateWidget({ habit: habitData, resume: resume ?? null, tField, t });
  }, [features.widget, courses.data, habitData, resume, tField, t]);

  if (courses.isPending) return <LoadingView />;
  if (courses.isError && !courses.data) return <ErrorView error={courses.error} onRetry={() => courses.refetch()} />;

  const refresh = () => { courses.refetch(); habit.refetch(); assignments.refetch(); };

  return (
    <Screen edges="top" refreshing={courses.isRefetching} onRefresh={refresh} testID="dashboard">
      <View style={{ gap: 2 }}>
        <T v="muted">{t('hello')}</T>
        <T v="title" testID="dashboard-greeting">{user?.name || t('student')}</T>
      </View>

      <WelcomeBanner />

      {habitData ? <HabitCard habit={habitData} compact /> : null}

      {resume ? (
        <Card testID="continue-card" style={{ backgroundColor: c.surfaceAlt }}>
          <T v="label">{t('continueLearning')}</T>
          <T v="h3" numberOfLines={2}>{tField(resume.course, 'title')}</T>
          {resume.nextLesson ? (
            <T v="muted" numberOfLines={2}>{t('nextLessonLabel')}: {tField(resume.nextLesson, 'title')}</T>
          ) : resume.openLessons === 0 ? <T v="muted">🔒 {t('noOpenLessonsYet')}</T> : null}
          <ProgressBar value={resume.progress?.percentage ?? 0} />
          <Button
            testID="continue-button"
            title={t('continueLearning')}
            icon="play"
            onPress={() => router.push(resume.nextLesson
              ? `/course/${resume.course.id}/lesson/${resume.nextLesson.id}`
              : `/course/${resume.course.id}`)}
          />
        </Card>
      ) : null}

      <Row gap={space.md}>
        <Card style={{ flex: 1 }}>
          <T v="faint">{t('activeCourses')}</T>
          <T v="h2">{active.length}</T>
        </Card>
        <Card style={{ flex: 1 }}>
          <T v="faint">{t('overallProgress')}</T>
          <T v="h2">{overall}%</T>
        </Card>
      </Row>

      {next ? (
        <>
          <SectionTitle title={t('asgNext')} action={t('viewAll')} onAction={() => router.push('/assignments')} />
          <Card testID="next-assignment" onPress={() => router.push(`/assignment/${next.id}?courseId=${next.courseId}`)}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Icon name="clipboard-outline" size={18} color={c.accent} />
              {next.isOverdue ? <Pill tone="danger" label={t('statusOverdue')} /> : next.submission?.status === 'RETURNED' ? <Pill tone="warning" label={t('statusReturned')} /> : null}
            </Row>
            <T v="h3" numberOfLines={2}>{next.title}</T>
            {next.course ? <T v="small" numberOfLines={1}>{tField(next.course, 'title')}</T> : null}
            {next.dueDate ? <T v="small">{t('due')} {formatDate(next.dueDate, dateLocale, true)}</T> : null}
          </Card>
        </>
      ) : null}

      <SectionTitle title={t('myCourses')} action={t('viewAll')} onAction={() => router.push('/courses')} />
      {active.length === 0 ? (
        <EmptyView icon="book-outline" title={t('noActiveCourses')} text={t('notEnrolledYet')} />
      ) : active.map((e) => (
        <Card key={e.course.id} onPress={() => router.push(`/course/${e.course.id}`)} testID={`course-card-${e.course.id}`}>
          <Row gap={space.md}>
            {e.course.image ? <Image source={{ uri: e.course.image }} style={{ width: 52, height: 52, borderRadius: radius.md }} contentFit="cover" /> : null}
            <View style={{ flex: 1, gap: 4 }}>
              <T v="h3" numberOfLines={2}>{tField(e.course, 'title')}</T>
              <T v="small">{e.progress?.percentage ?? 0}% · {t('lessonsOpenOf', { open: e.openLessons, total: e.course._count?.lessons ?? e.openLessons })}</T>
            </View>
          </Row>
          <ProgressBar value={e.progress?.percentage ?? 0} height={6} />
        </Card>
      ))}
    </Screen>
  );
}
