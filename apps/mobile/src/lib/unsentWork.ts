/**
 * Local work that a sign-out would delete (clearUserData wipes `quiz.` and `draft.` keys):
 * quiz answers not yet accepted by the server and assignment drafts. Pure, unit-tested.
 */
import { getJSON, kv, type KV } from './kv';

export interface UnsentWork {
  quizAnswers: number;
  drafts: number;
}

export function unsentWork(store: KV = kv()): UnsentWork {
  const pending = getJSON<unknown[]>('quiz.pending', [], store);
  const drafts = store.keys().filter((k) => k.startsWith('draft.assignment.')).length;
  return { quizAnswers: Array.isArray(pending) ? pending.length : 0, drafts };
}

export function hasUnsentWork(w: UnsentWork): boolean {
  return w.quizAnswers > 0 || w.drafts > 0;
}
