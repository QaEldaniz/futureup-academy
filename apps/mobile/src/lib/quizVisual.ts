/**
 * Pure helpers for the visual quiz screens (progress segments, option letters, score tiers,
 * answer stats and the attempt-history chart). No React here, so they are unit-tested.
 */

/** A, B, C … Z, then 27, 28 … for very long option lists. */
export function optionLetter(i: number): string {
  return i >= 0 && i < 26 ? String.fromCharCode(65 + i) : String(i + 1);
}

export type SegmentState = 'current' | 'answered' | 'refused' | 'empty';

/** State of each progress segment (current question wins over answered / refused). */
export function progressSegments(
  ids: string[], current: number, answered: (id: string) => boolean, refused: (id: string) => boolean,
): SegmentState[] {
  return ids.map((id, i) => (i === current ? 'current' : refused(id) ? 'refused' : answered(id) ? 'answered' : 'empty'));
}

export type TierKey = 'top' | 'pass' | 'almost' | 'study';
export interface ScoreTier { key: TierKey; emoji: string; textKey: string }

const TIERS: Record<TierKey, ScoreTier> = {
  top: { key: 'top', emoji: '🏆', textKey: 'mQzTierTop' },
  pass: { key: 'pass', emoji: '🎉', textKey: 'mQzTierPass' },
  almost: { key: 'almost', emoji: '💪', textKey: 'mQzTierAlmost' },
  study: { key: 'study', emoji: '📚', textKey: 'mQzTierStudy' },
};

/** Default pass mark for the tier when the quiz has none (same as the web results page). */
export const DEFAULT_TIER_PASS = 70;

/**
 * Emoji tier of a score: ≥90 🏆 (only when passed), passed 🎉, ≥50 💪, else 📚.
 * `passed` from the server wins; without it the pass mark (or 70) decides. null score → null.
 */
export function scoreTier(score: number | null | undefined, passed?: boolean | null, passingScore?: number | null): ScoreTier | null {
  if (score == null || !Number.isFinite(score)) return null;
  const ok = typeof passed === 'boolean' ? passed : score >= (passingScore || DEFAULT_TIER_PASS);
  if (ok && score >= 90) return TIERS.top;
  if (ok) return TIERS.pass;
  if (score >= 50) return TIERS.almost;
  return TIERS.study;
}

export interface AnswerStats { correct: number; wrong: number; pending: number; total: number }

/** Counts of the reviewed answers (isCorrect null = waiting for the teacher). */
export function answerStats(answers: { isCorrect: boolean | null }[] | null | undefined): AnswerStats {
  const s: AnswerStats = { correct: 0, wrong: 0, pending: 0, total: 0 };
  for (const a of answers ?? []) {
    s.total++;
    if (a.isCorrect === true) s.correct++;
    else if (a.isCorrect === false) s.wrong++;
    else s.pending++;
  }
  return s;
}

/** "4m 05s" / "45s" */
export function formatDuration(sec: number | null | undefined): string | null {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return null;
  const s = Math.round(sec);
  const m = Math.floor(s / 60);
  return m ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`;
}

export interface HistoryAttempt { id: string; score: number | null; status: string; startedAt: string }
export interface HistoryPoint { id: string; score: number; current: boolean }

/**
 * Scored, finished attempts in chronological order (oldest → newest), at most `limit` newest.
 * Input comes newest first (GET /api/quizzes/student/:quizId/attempts).
 */
export function historyPoints(attempts: HistoryAttempt[] | null | undefined, currentId?: string, limit = 10): HistoryPoint[] {
  return (attempts ?? [])
    .filter((a) => a.status !== 'IN_PROGRESS' && a.score != null && Number.isFinite(a.score))
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
    .slice(0, limit)
    .reverse()
    .map((a) => ({ id: a.id, score: Math.max(0, Math.min(100, a.score as number)), current: a.id === currentId }));
}

// Attempts completed on this device in this session: their results screen plays the celebration once.
// Kept in memory (not a route param) so a deep link cannot trigger it.
const fresh = new Set<string>();
export function markFreshResult(attemptId: string) { fresh.add(attemptId); }
/** true once for an attempt completed just now */
export function takeFreshResult(attemptId: string | undefined): boolean {
  if (!attemptId || !fresh.has(attemptId)) return false;
  fresh.delete(attemptId);
  return true;
}
