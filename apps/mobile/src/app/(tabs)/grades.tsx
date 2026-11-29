import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { View } from 'react-native';
import { Card, EmptyView, ErrorView, LoadingView, Pill, Row, Screen, T } from '@/components/ui';
import { qk } from '@/hooks/queries';
import { useActivitySection } from '@/lib/activity';
import { endpoints } from '@/lib/api';
import type { GradeItem } from '@/lib/api/types';
import { formatDate, useI18n } from '@/lib/i18n';
import { gradeTypeLabel } from '@/lib/labels';
import { space, useTheme } from '@/lib/theme';

const pct = (g: GradeItem) => (g.maxValue ? Math.round((g.value / g.maxValue) * 100) : 0);

/** Average and grades per course — the same feed as the website (GET /api/student/grades). */
export default function GradesScreen() {
  useActivitySection('other');
  const { t, tField, dateLocale } = useI18n();
  const { c } = useTheme();
  const q = useQuery({ queryKey: qk.grades, queryFn: endpoints.grades });

  const groups = useMemo(() => {
    const m = new Map<string, { title: string; items: GradeItem[] }>();
    for (const g of q.data?.items ?? []) {
      const key = g.course?.id ?? '-';
      if (!m.has(key)) m.set(key, { title: g.course ? tField(g.course, 'title') : '—', items: [] });
      m.get(key)!.items.push(g);
    }
    for (const v of m.values()) v.items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return [...m.values()];
  }, [q.data, tField]);

  if (q.isPending) return <LoadingView />;
  if (q.isError && !q.data) return <ErrorView error={q.error} onRetry={() => q.refetch()} />;
  const avg = q.data?.average;

  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => q.refetch()} testID="grades-screen">
      <Row gap={space.md}>
        <Card style={{ flex: 1 }}>
          <T v="faint">{t('overallAverage')}</T>
          <T v="title" testID="grades-average">{avg != null ? `${Math.round(Number(avg))}%` : '—'}</T>
        </Card>
        <Card style={{ flex: 1 }}>
          <T v="faint">{t('totalGrades')}</T>
          <T v="title">{q.data?.items.length ?? 0}</T>
        </Card>
      </Row>
      {groups.length === 0 ? <EmptyView icon="stats-chart-outline" title={t('noGradesYet')} /> : groups.map((grp) => {
        const courseAvg = Math.round(grp.items.reduce((s, g) => s + pct(g), 0) / grp.items.length);
        return (
          <Card key={grp.title}>
            <Row style={{ justifyContent: 'space-between' }}>
              <T v="h3" style={{ flex: 1 }} numberOfLines={2}>{grp.title}</T>
              <T v="h3" color={courseAvg >= 70 ? c.success : courseAvg >= 50 ? c.warning : c.danger}>{courseAvg}%</T>
            </Row>
            {grp.items.map((g) => {
              const p = pct(g);
              return (
                <View key={`${g.source ?? 'G'}-${g.id}`} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 6, borderTopWidth: 1, borderTopColor: c.border }}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <T numberOfLines={2} style={{ fontWeight: '600' }}>{g.title || (g.lesson ? tField(g.lesson, 'title') : gradeTypeLabel(g.type, t))}</T>
                    <Row gap={6}>
                      <Pill label={gradeTypeLabel(g.type, t)} />
                      <T v="faint">{formatDate(g.createdAt, dateLocale)}</T>
                    </Row>
                    {g.comment ? <T v="small" numberOfLines={3}>{g.comment}</T> : null}
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <T style={{ fontWeight: '800', color: p >= 70 ? c.success : p >= 50 ? c.warning : c.danger }}>{g.value}/{g.maxValue}</T>
                    <T v="faint">{p}%</T>
                  </View>
                </View>
              );
            })}
          </Card>
        );
      })}
    </Screen>
  );
}
