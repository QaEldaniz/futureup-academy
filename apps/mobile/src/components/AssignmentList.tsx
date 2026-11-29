import { FlashList } from '@shopify/flash-list';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import type { StudentAssignment } from '@/lib/api/types';
import { useI18n } from '@/lib/i18n';
import { radius, space, useTheme } from '@/lib/theme';
import { AssignmentItem, matchesFilter, type AssignmentFilter } from './AssignmentItem';
import { EmptyView, T } from './ui';

/** Filter chips with counters (over the full list), like the website's AssignmentFilterCards. */
export function AssignmentList({ items, showCourse, refreshing, onRefresh }: {
  items: StudentAssignment[]; showCourse?: boolean; refreshing?: boolean; onRefresh?: () => void;
}) {
  const { t } = useI18n();
  const { c } = useTheme();
  const [filter, setFilter] = useState<AssignmentFilter>('all');
  const filters: { key: AssignmentFilter; label: string }[] = [
    { key: 'all', label: t('total') },
    { key: 'pending', label: t('statusPending') },
    { key: 'submitted', label: t('statusSubmitted') },
    { key: 'graded', label: t('statusGraded') },
    { key: 'overdue', label: t('statusOverdue') },
  ];
  const shown = useMemo(() => items.filter((a) => matchesFilter(a, filter)), [items, filter]);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <FlashList
        data={shown}
        keyExtractor={(a) => a.id}
        renderItem={({ item }) => <View style={{ marginBottom: space.md }}><AssignmentItem a={item} showCourse={showCourse} /></View>}
        contentContainerStyle={{ padding: space.lg, paddingBottom: 48 }}
        refreshing={refreshing}
        onRefresh={onRefresh}
        ListHeaderComponent={(
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm, paddingBottom: space.lg }}>
            {filters.map((f) => {
              const on = f.key === filter;
              const n = items.filter((a) => matchesFilter(a, f.key)).length;
              return (
                <Pressable key={f.key} testID={`asg-filter-${f.key}`} onPress={() => setFilter(f.key)}
                  style={{ paddingHorizontal: space.md, paddingVertical: 8, borderRadius: radius.pill, backgroundColor: on ? c.primary : c.surface, borderWidth: 1, borderColor: on ? c.primary : c.border }}>
                  <T v="small" color={on ? c.onPrimary : c.text} style={{ fontWeight: '700' }}>{f.label} · {n}</T>
                </Pressable>
              );
            })}
          </ScrollView>
        )}
        ListEmptyComponent={<EmptyView icon="clipboard-outline" title={items.length ? t('asgNoneForFilter') : t('noAssignmentsYet')} />}
      />
    </View>
  );
}
