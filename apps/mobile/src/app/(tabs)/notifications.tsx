import { FlashList } from '@shopify/flash-list';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { EmptyView, ErrorView, Icon, LoadingView, T, type IconName } from '@/components/ui';
import { qk } from '@/hooks/queries';
import { endpoints } from '@/lib/api';
import type { AppNotification } from '@/lib/api/types';
import { mapLinkToRoute } from '@/lib/deeplinks';
import { formatDate, useI18n } from '@/lib/i18n';
import { radius, space, useTheme } from '@/lib/theme';

const ICONS: Record<string, IconName> = {
  NEW_ASSIGNMENT: 'clipboard-outline',
  ASSIGNMENT_GRADED: 'checkmark-done-outline',
  ASSIGNMENT_DUE: 'alarm-outline',
  NEW_MESSAGE: 'chatbubble-outline',
  NEW_GRADE: 'stats-chart-outline',
  QUIZ_GRADED: 'help-circle-outline',
  NEW_QUIZ: 'help-circle-outline',
  BADGE_EARNED: 'ribbon-outline',
  COURSE_UPDATE: 'book-outline',
  SYSTEM: 'flame-outline',
};

/** Notification feed + unread counter (tab badge). Tapping opens the linked screen. */
export default function NotificationsScreen() {
  const { t, dateLocale } = useI18n();
  const { c } = useTheme();
  const qc = useQueryClient();
  const q = useInfiniteQuery({
    queryKey: qk.notifications,
    queryFn: ({ pageParam }) => endpoints.notifications(pageParam),
    initialPageParam: 1,
    getNextPageParam: (last, all) => (all.length < last.totalPages ? all.length + 1 : undefined),
  });

  const markRead = useMutation({
    mutationFn: endpoints.markRead,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['notifications'] }); },
  });
  const markAll = useMutation({
    mutationFn: endpoints.markAllRead,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['notifications'] }); },
  });

  const open = (n: AppNotification) => {
    if (!n.isRead) markRead.mutate(n.id);
    const route = mapLinkToRoute(n.link);
    if (route && route !== '/notifications') router.push(route as never);
  };

  if (q.isPending) return <LoadingView />;
  if (q.isError && !q.data) return <ErrorView error={q.error} onRetry={() => q.refetch()} />;
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const unread = q.data?.pages[0]?.unreadCount ?? 0;

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }} testID="notifications-screen">
      <FlashList
        data={items}
        keyExtractor={(n) => n.id}
        contentContainerStyle={{ padding: space.lg, paddingBottom: 48 }}
        refreshing={q.isRefetching}
        onRefresh={() => q.refetch()}
        onEndReached={() => { if (q.hasNextPage && !q.isFetchingNextPage) q.fetchNextPage(); }}
        ListHeaderComponent={unread > 0 ? (
          <Pressable onPress={() => markAll.mutate()} style={{ alignSelf: 'flex-end', marginBottom: space.md }} testID="mark-all-read">
            <T v="small" color={c.accent} style={{ fontWeight: '700' }}>{t('mMarkAllRead')} ({unread})</T>
          </Pressable>
        ) : null}
        ListEmptyComponent={<EmptyView icon="notifications-off-outline" title={t('mNoNotifications')} />}
        renderItem={({ item: n }) => (
          <Pressable onPress={() => open(n)} testID={`notification-${n.id}`}
            style={({ pressed }) => ({
              flexDirection: 'row', gap: space.md, padding: space.md, marginBottom: space.sm, borderRadius: radius.md,
              backgroundColor: n.isRead ? c.surface : c.surfaceAlt, opacity: pressed ? 0.8 : 1,
            })}>
            <Icon name={ICONS[n.type] ?? 'notifications-outline'} size={22} color={n.isRead ? c.textFaint : c.accent} />
            <View style={{ flex: 1, gap: 2 }}>
              <T style={{ fontWeight: n.isRead ? '500' : '700' }}>{n.title}</T>
              <T v="muted" numberOfLines={3}>{n.message}</T>
              <T v="faint">{formatDate(n.createdAt, dateLocale, true)}</T>
            </View>
            {!n.isRead ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.primary, marginTop: 6 }} /> : null}
          </Pressable>
        )}
      />
    </View>
  );
}
