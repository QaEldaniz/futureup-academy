import { useNetInfo } from '@react-native-community/netinfo';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useI18n } from '@/lib/i18n';
import { useTheme } from '@/lib/theme';
import { Icon, T } from './ui';

/** Thin banner at the top while the phone is offline. */
export function OfflineBanner() {
  const net = useNetInfo();
  const { t } = useI18n();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const offline = net.isConnected === false || net.isInternetReachable === false;
  if (!offline) return null;
  return (
    <View testID="offline-banner" pointerEvents="none"
      style={{ position: 'absolute', top: 0, left: 0, right: 0, paddingTop: insets.top + 4, paddingBottom: 6, backgroundColor: c.warning, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6, zIndex: 100 }}>
      <Icon name="cloud-offline" size={14} color="#1a1300" />
      <T v="small" color="#1a1300" style={{ fontWeight: '700' }}>{t('mOfflineBanner')}</T>
    </View>
  );
}
