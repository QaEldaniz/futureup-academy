import { useQuery } from '@tanstack/react-query';
import { APP_VERSION } from '@/config';
import { endpoints } from './api';
import type { AppConfig } from './api/types';
import { resolveFeatures, type Features } from './features';
import { getJSON, setJSON } from './kv';
import { isUpdateRequired } from './semver';

const KEY = 'settings.appConfig';

/**
 * GET /api/app/config (public). The last answer is cached so an outdated app stays blocked
 * offline too. No endpoint (404) or no network -> the app is allowed to run.
 */
export function useAppConfig() {
  const q = useQuery({
    queryKey: ['appConfig'],
    queryFn: async () => {
      const cfg = await endpoints.appConfig();
      if (cfg) setJSON(KEY, cfg);
      return cfg;
    },
    staleTime: 15 * 60_000,
    retry: 1,
    initialData: () => getJSON<AppConfig | null>(KEY, null) ?? undefined,
    initialDataUpdatedAt: 0,
  });
  const cfg = q.data ?? null;
  return {
    config: cfg,
    updateRequired: isUpdateRequired(APP_VERSION, cfg?.minVersion),
    features: resolveFeatures(cfg),
  };
}

/** Feature flags (habit, reminders, widget, aiTutor, messages); defaults when the config is unavailable. */
export function useFeatures(): Features {
  return useAppConfig().features;
}
