import { router } from 'expo-router';
import { View } from 'react-native';
import type { StudentAssignment } from '@/lib/api/types';
import { formatDate, useI18n } from '@/lib/i18n';
import { useTheme } from '@/lib/theme';
import { Card, Icon, Pill, Row, T, type Tone } from './ui';

export type AssignmentFilter = 'all' | 'pending' | 'submitted' | 'graded' | 'overdue';

export const subStatus = (a: StudentAssignment) => a.submission?.status || 'NOT_SUBMITTED';
export const isPending = (a: StudentAssignment) => ['NOT_SUBMITTED', 'RETURNED'].includes(subStatus(a));
export const canSubmit = (a: StudentAssignment) => subStatus(a) !== 'GRADED';

export function matchesFilter(a: StudentAssignment, f: AssignmentFilter) {
  const st = subStatus(a);
  if (f === 'pending') return isPending(a);
  if (f === 'submitted') return st === 'SUBMITTED' || st === 'LATE';
  if (f === 'graded') return st === 'GRADED';
  if (f === 'overdue') return a.isOverdue;
  return true;
}

/** Same statuses and labels as the website's AssignmentStatusBadge. */
export function statusBadge(a: StudentAssignment, t: (k: string) => string): { label: string; tone: Tone } {
  const st = subStatus(a);
  if (a.isOverdue && st === 'NOT_SUBMITTED') return { label: t('statusOverdue'), tone: 'danger' };
  switch (st) {
    case 'SUBMITTED': return { label: t('statusSubmitted'), tone: 'info' };
    case 'LATE': return { label: `${t('statusSubmitted')} · ${t('statusLate')}`, tone: 'warning' };
    case 'GRADED': return { label: a.submission?.grade != null ? `${t('statusGraded')} · ${a.submission.grade}/${a.maxScore}` : t('statusGraded'), tone: 'success' };
    case 'RETURNED': return { label: t('statusReturned'), tone: 'warning' };
    default: return { label: t('statusPending'), tone: 'neutral' };
  }
}

export function AssignmentItem({ a, showCourse }: { a: StudentAssignment; showCourse?: boolean }) {
  const { t, tField, dateLocale } = useI18n();
  const { c } = useTheme();
  const b = statusBadge(a, t);
  return (
    <Card testID={`assignment-${a.id}`} onPress={() => router.push(`/assignment/${a.id}?courseId=${a.courseId}`)}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Pill label={b.label} tone={b.tone} testID="asg-status" />
        {a.dueDate ? (
          <Row gap={4}>
            <Icon name="calendar-outline" size={14} color={a.isOverdue ? c.danger : c.textFaint} />
            <T v="faint" color={a.isOverdue ? c.danger : undefined}>{formatDate(a.dueDate, dateLocale)}</T>
          </Row>
        ) : null}
      </Row>
      <T v="h3" numberOfLines={2}>{a.title}</T>
      <View style={{ gap: 2 }}>
        {showCourse && a.course ? <T v="small" numberOfLines={1}>{tField(a.course, 'title')}</T> : null}
        {a.lesson ? <T v="faint" numberOfLines={1}>{t('lesson')} {a.lessonNumber ? `${a.lessonNumber}: ` : ''}{tField(a.lesson, 'title')}</T> : null}
      </View>
    </Card>
  );
}
