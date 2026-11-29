/**
 * Offline-safe quiz answers.
 *
 * Every answer is written locally first (per attempt) and queued for
 * POST /api/quizzes/student/attempts/:attemptId/answer. The queue is flushed right away and again
 * whenever the connection comes back; an answer is removed from the queue only after the server
 * accepted it. A later answer to the same question replaces the queued one (the server upserts).
 *
 * An answer the server refuses for good (4xx: time is over, attempt already closed, question not
 * part of the attempt...) is not dropped silently: it is moved to a per-attempt "rejected" list so
 * the screen can tell the student which answers were not accepted. The quiz screen never reads
 * `isCorrect` from the answer response: correctness is shown only on the results screen, after the
 * attempt is completed (the server may stop returning it during an attempt).
 */
import { isApiError } from './api/errors';
import { getJSON, kv, setJSON, type KV } from './kv';

export type AnswerValue = string[];

export interface PendingAnswer {
  attemptId: string;
  questionId: string;
  answer: AnswerValue;
  ts: number;
}

/** Why the server refused an answer for good. */
export type RejectCode = 'TIME_EXPIRED' | 'ATTEMPT_CLOSED' | (string & {});

/** What the sender reports for one answer: accepted, rejected for good (with the reason), or retry later. */
export type SendResult = 'ok' | 'retry' | { rejected: RejectCode };

export interface RejectedAnswer {
  questionId: string;
  code: RejectCode;
  ts: number;
}

const QUEUE_KEY = 'quiz.pending';
const answersKey = (attemptId: string) => `quiz.answers.${attemptId}`;
const rejectedKey = (attemptId: string) => `quiz.rejected.${attemptId}`;

/**
 * Classifies a failed POST .../answer. Network trouble, 5xx, 429 and auth problems (401 / temporary
 * password) are retried later. Everything else is a final refusal:
 * - TIME_EXPIRED — new server (`code`), or the old server's 400 "Time limit exceeded";
 * - ATTEMPT_CLOSED — 404 "Attempt not found or already completed" (the server closed the attempt,
 *   e.g. finalized it as timed out);
 * - any other server `code` / generic code (question not part of the attempt, ...).
 */
export function classifyAnswerError(e: unknown): SendResult {
  if (!isApiError(e)) return 'retry';
  if (e.isNetwork || e.status >= 500 || e.status === 429 || e.status === 401) return 'retry';
  if (e.code === 'PASSWORD_CHANGE_REQUIRED' || e.code === 'SESSION_EXPIRED') return 'retry';
  if (isTimeExpiredError(e)) return { rejected: 'TIME_EXPIRED' };
  if (e.status === 404 && /attempt/i.test(e.message)) return { rejected: 'ATTEMPT_CLOSED' };
  return { rejected: e.code || `HTTP_${e.status}` };
}

/** Time limit of the attempt is over (new server: code TIME_EXPIRED; old server: 400 "Time limit exceeded"). */
export function isTimeExpiredError(e: unknown): boolean {
  return isApiError(e) && (e.code === 'TIME_EXPIRED' || /time limit exceeded/i.test(e.message));
}

/** The attempt cannot take answers any more (time over or already closed on the server). */
export function endsAttempt(code: RejectCode) {
  return code === 'TIME_EXPIRED' || code === 'ATTEMPT_CLOSED';
}

export class AnswerBuffer {
  private flushing: Promise<number> | null = null;

  constructor(private store: KV = kv()) {}

  /** Local copy of all answers of an attempt (restores the UI after a restart). */
  answers(attemptId: string): Record<string, AnswerValue> {
    return getJSON<Record<string, AnswerValue>>(answersKey(attemptId), {}, this.store);
  }

  pending(attemptId?: string): PendingAnswer[] {
    const q = getJSON<PendingAnswer[]>(QUEUE_KEY, [], this.store);
    return attemptId ? q.filter((a) => a.attemptId === attemptId) : q;
  }

  /** Answers of an attempt the server refused for good (newest refusal per question). */
  rejected(attemptId: string): RejectedAnswer[] {
    return getJSON<RejectedAnswer[]>(rejectedKey(attemptId), [], this.store);
  }

  /** Saves the answer locally and queues it for sending (a new answer replaces an earlier refusal). */
  record(attemptId: string, questionId: string, answer: AnswerValue, now = Date.now()) {
    const all = this.answers(attemptId);
    all[questionId] = answer;
    setJSON(answersKey(attemptId), all, this.store);
    const q = this.pending().filter((a) => !(a.attemptId === attemptId && a.questionId === questionId));
    q.push({ attemptId, questionId, answer, ts: now });
    setJSON(QUEUE_KEY, q, this.store);
    const rej = this.rejected(attemptId);
    if (rej.some((r) => r.questionId === questionId)) {
      setJSON(rejectedKey(attemptId), rej.filter((r) => r.questionId !== questionId), this.store);
    }
  }

  private reject(item: PendingAnswer, code: RejectCode) {
    const rej = this.rejected(item.attemptId).filter((r) => r.questionId !== item.questionId);
    rej.push({ questionId: item.questionId, code, ts: item.ts });
    setJSON(rejectedKey(item.attemptId), rej, this.store);
  }

  /**
   * Sends queued answers in order. Stops at the first 'retry' (offline): the rest stays queued.
   * A refused answer leaves the queue and is listed in rejected(). Returns the number of answers
   * still pending. Concurrent calls share one run.
   */
  flush(send: (a: PendingAnswer) => Promise<SendResult>, attemptId?: string): Promise<number> {
    if (this.flushing) return this.flushing;
    const run = (async () => {
      {
        for (const item of this.pending(attemptId)) {
          let result: SendResult;
          try {
            result = await send(item);
          } catch {
            result = 'retry';
          }
          if (result === 'retry') break;
          if (typeof result === 'object') this.reject(item, result.rejected);
          // remove exactly this version (a newer answer may have been queued meanwhile)
          const q = this.pending().filter((a) => !(a.attemptId === item.attemptId && a.questionId === item.questionId && a.ts === item.ts));
          setJSON(QUEUE_KEY, q, this.store);
        }
        return this.pending(attemptId).length;
      }
    })();
    // Cleared after the run settles. (Clearing inside the async body would run synchronously for an
    // empty queue — before `this.flushing` is assigned — and leave a settled promise behind forever.)
    this.flushing = run;
    const clear = () => { if (this.flushing === run) this.flushing = null; };
    run.then(clear, clear);
    return run;
  }

  /** Forget an attempt (completed / timed out). */
  clear(attemptId: string) {
    this.store.remove(answersKey(attemptId));
    this.store.remove(rejectedKey(attemptId));
    setJSON(QUEUE_KEY, this.pending().filter((a) => a.attemptId !== attemptId), this.store);
  }
}

/** Seconds left of a timed attempt, from the server's startedAt (never from the local start). */
export function remainingSeconds(startedAt: string, timeLimitMin: number | null, nowMs: number, clockSkewMs = 0): number | null {
  if (!timeLimitMin) return null;
  const start = Date.parse(startedAt);
  if (!Number.isFinite(start)) return null;
  const elapsed = Math.floor((nowMs + clockSkewMs - start) / 1000);
  return Math.max(0, timeLimitMin * 60 - elapsed);
}

export function formatClock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** 1-based numbers of the given questions in the attempt's order (unknown ids are skipped). */
export function questionNumbers(questionIds: string[], ids: string[]): number[] {
  return ids.map((id) => questionIds.indexOf(id) + 1).filter((n) => n > 0).sort((a, b) => a - b);
}

/** Index numbers (1-based) of questions without an answer. */
export function unansweredNumbers(questionIds: string[], answers: Record<string, AnswerValue>): number[] {
  return questionIds
    .map((id, i) => ({ id, n: i + 1 }))
    .filter(({ id }) => {
      const a = answers[id];
      return !a || a.length === 0 || a.every((x) => !String(x).trim());
    })
    .map(({ n }) => n);
}
