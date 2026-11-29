import NetInfo from '@react-native-community/netinfo';
import { focusManager, onlineManager, QueryClient } from '@tanstack/react-query';
import { AppState, Platform } from 'react-native';
import { isApiError } from './api/errors';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 30 * 60_000,
      retry: (count, err) => {
        // never retry what will not change by retrying
        if (isApiError(err) && err.status >= 400 && err.status < 500) return false;
        return count < 2;
      },
      networkMode: 'offlineFirst',
    },
    mutations: { networkMode: 'always' },
  },
});

let wired = false;
/** Online status from NetInfo and refetch-on-focus from AppState (React Query has no DOM here). */
export function wireReactQuery() {
  if (wired) return;
  wired = true;
  onlineManager.setEventListener((setOnline) =>
    NetInfo.addEventListener((s) => setOnline(s.isConnected !== false && s.isInternetReachable !== false)),
  );
  AppState.addEventListener('change', (s) => {
    if (Platform.OS !== 'web') focusManager.setFocused(s === 'active');
  });
}
