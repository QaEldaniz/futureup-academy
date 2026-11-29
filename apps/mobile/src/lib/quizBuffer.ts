/**
 * Offline-safe quiz answers.
 *
 * Every answer is written locally first (per attempt) and queued for
 * POST /api/quizzes/student/attempts/:attemptId/answer. The queue is flushed right away and again
 * whenever the connection comes back; an answer is removed from the queue only after the server
 * accepted it. A later answer to the same question replaces the queued one (the server upserts).
 */
import { getJSON, kv, setJSON, type KV } from './kv';

export type AnswerValue = string[];

export interface PendingAnswer {
  attemptId: string;
  questionId: string;
  answer: AnswerValue;
  ts: number;
}

/** What the sender reports for one answer: accepted, rejected for good (drop it), or retry later. */
export type SendResult = 'ok' | 'drop' | 'retry';

const QUEUE_KEY = 'quiz.pending';
const answersKey = (attemptId: string) => `quiz.answers.${attemptId}`;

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

  /** Saves the answer locally and queues it for sending. */
  record(attemptId: string, questionId: string, answer: AnswerValue, now = Date.now()) {
    const all = this.answers(attemptId);
    all[questionId] = answer;
    setJSON(answersKey(attemptId), all, this.store);
    const q = this.pending().filter((a) => !(a.attemptId === attemptId && a.questionId === questionId));
    q.push({ attemptId, questionId, answer, ts: now });
    setJSON(QUEUE_KEY, q, this.store);
  }

  /**
   * Sends queued answers in order. Stops at the first 'retry' (offline): the rest stays queued.
   * Returns the number of answers still pending. Concurrent calls share one run.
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
