import { Tabs } from 'expo-router/js-tabs';
import type { ColorValue } from 'react-native';
import { Icon, type IconName } from '@/components/ui';
import { useUnreadCount } from '@/hooks/queries';
import { useI18n } from '@/lib/i18n';
import { useTheme } from '@/lib/theme';

const icon = (name: IconName, active: IconName) =>
  function TabIcon({ color, focused, size }: { color: ColorValue; focused: boolean; size: number }) {
    return <Icon name={focused ? active : name} color={color as string} size={size} />;
  };

export default function TabsLayout() {
  const { t } = useI18n();
  const { c } = useTheme();
  const unread = useUnreadCount();
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: c.surface },
        headerTintColor: c.text,
        headerShadowVisible: false,
        tabBarStyle: { backgroundColor: c.surface, borderTopColor: c.border },
        tabBarActiveTintColor: c.primary,
        tabBarInactiveTintColor: c.textFaint,
        sceneStyle: { backgroundColor: c.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: t('navDashboard'), headerShown: false, tabBarButtonTestID: 'tab-home', tabBarIcon: icon('home-outline', 'home') }} />
      <Tabs.Screen name="courses" options={{ title: t('navMyCourses'), tabBarButtonTestID: 'tab-courses', tabBarIcon: icon('book-outline', 'book') }} />
      <Tabs.Screen name="grades" options={{ title: t('navGrades'), tabBarButtonTestID: 'tab-grades', tabBarIcon: icon('stats-chart-outline', 'stats-chart') }} />
      <Tabs.Screen
        name="notifications"
        options={{
          title: t('mNotifications'), tabBarButtonTestID: 'tab-notifications', tabBarIcon: icon('notifications-outline', 'notifications'),
          tabBarBadge: unread.data ? (unread.data > 99 ? '99+' : unread.data) : undefined,
        }}
      />
      <Tabs.Screen name="profile" options={{ title: t('navProfile'), tabBarButtonTestID: 'tab-profile', tabBarIcon: icon('person-circle-outline', 'person-circle') }} />
    </Tabs>
  );
}
