/**
 * Feature flags from GET /api/app/config `features` (contract: "Конфиг приложения").
 * Each flag falls back to the app's behaviour before flags existed when the config is unavailable
 * (no network on first launch, 404 on an old server) or the flag is missing / not a boolean:
 * habit, reminders and the widget are on; the AI tutor and messages have no screens in the app.
 * Pure function, unit-tested; useFeatures() in appConfig.ts reads the cached config.
 */
import type { AppConfig } from './api/types';

export interface Features {
  /** streak & daily goal: home card, /habit screen, profile entry, widget streak */
  habit: boolean;
  /** study reminder switches and hour */
  reminders: boolean;
  /** home-screen widget snapshot */
  widget: boolean;
  /** AI tutor (no screen in the app yet) */
  aiTutor: boolean;
  /** messages (no screen in the app yet) */
  messages: boolean;
}

export const DEFAULT_FEATURES: Features = { habit: true, reminders: true, widget: true, aiTutor: false, messages: false };

export function resolveFeatures(cfg: Pick<AppConfig, 'features'> | null | undefined): Features {
  const f = cfg?.features && typeof cfg.features === 'object' ? cfg.features : {};
  const pick = (k: keyof Features) => (typeof f[k] === 'boolean' ? f[k] : DEFAULT_FEATURES[k]);
  return {
    habit: pick('habit'),
    // reminders belong to the habit: no habit -> no reminder switches either
    reminders: pick('habit') && pick('reminders'),
    widget: pick('widget'),
    aiTutor: pick('aiTutor'),
    messages: pick('messages'),
  };
}
