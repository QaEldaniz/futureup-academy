/**
 * Per-student local state of the buddy and the first-run screens, in the kv store:
 *   firstRun.<studentId>.welcome     '1' = welcome banner dismissed
 *   firstRun.<studentId>.onboarding  '1' = "how the app works" seen (finished or skipped)
 *   buddy.<studentId>.muted          '1' = proactive bubbles off (the chat stays available)
 *   buddy.<studentId>.memory         rule engine memory (cooldowns, once-keys, local counters)
 * Keyed by student, so another student on the same phone gets their own welcome and tour.
 * Not removed on logout on purpose (the welcome / tour must not come back after re-login); the
 * memory holds only ids, timestamps and counters — no lesson content, no answers.
 */
import { getJSON, kv, setJSON, type KV } from '../kv';
import { emptyMemory, normalizeMemory, type BuddyMemory } from './rules';

const k = {
  welcome: (id: string) => `firstRun.${id}.welcome`,
  onboarding: (id: string) => `firstRun.${id}.onboarding`,
  muted: (id: string) => `buddy.${id}.muted`,
  memory: (id: string) => `buddy.${id}.memory`,
};

export const firstRun = {
  welcomeDismissed: (id: string, s: KV = kv()) => s.get(k.welcome(id)) === '1',
  dismissWelcome: (id: string, s: KV = kv()) => s.set(k.welcome(id), '1'),
  onboardingSeen: (id: string, s: KV = kv()) => s.get(k.onboarding(id)) === '1',
  markOnboardingSeen: (id: string, s: KV = kv()) => s.set(k.onboarding(id), '1'),
};

export const buddyStore = {
  muted: (id: string, s: KV = kv()) => s.get(k.muted(id)) === '1',
  setMuted: (id: string, on: boolean, s: KV = kv()) => s.set(k.muted(id), on ? '1' : '0'),
  loadMemory: (id: string, s: KV = kv()): BuddyMemory => normalizeMemory(getJSON<unknown>(k.memory(id), emptyMemory(), s)),
  saveMemory: (id: string, m: BuddyMemory, s: KV = kv()) => setJSON(k.memory(id), m, s),
};
