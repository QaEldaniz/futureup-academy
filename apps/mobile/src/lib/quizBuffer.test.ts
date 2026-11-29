import { ApiError, parseApiError } from './api/errors';
import { memoryKV } from './kv';
import {
  AnswerBuffer, classifyAnswerError, endsAttempt, formatClock, isTimeExpiredError, questionNumbers, remainingSeconds,
  unansweredNumbers, type PendingAnswer, type SendResult,
} from './quizBuffer';

describe('AnswerBuffer (offline quiz answers)', () => {
  it('keeps answers locally and survives a "restart" (new buffer on the same storage)', () => {
    const store = memoryKV();
    const b = new AnswerBuffer(store);
    b.record('att1', 'q1', ['o1']);
    b.record('att1', 'q2', ['text']);
    const again = new AnswerBuffer(store);
    expect(again.answers('att1')).toEqual({ q1: ['o1'], q2: ['text'] });
    expect(again.pending('att1')).toHaveLength(2);
  });

  it('a newer answer to the same question replaces the queued one', () => {
    const b = new AnswerBuffer(memoryKV());
    b.record('att1', 'q1', ['o1'], 1);
    b.record('att1', 'q1', ['o2'], 2);
    expect(b.pending()).toEqual([{ attemptId: 'att1', questionId: 'q1', answer: ['o2'], ts: 2 }]);
  });

  it('sends everything when online and empties the queue', async () => {
    const b = new AnswerBuffer(memoryKV());
    b.record('att1', 'q1', ['o1']);
    b.record('att1', 'q2', ['o3']);
    const sent: PendingAnswer[] = [];
    const left = await b.flush(async (a) => { sent.push(a); return 'ok'; });
    expect(left).toBe(0);
    expect(sent.map((s) => s.questionId)).toEqual(['q1', 'q2']);
    expect(b.answers('att1')).toEqual({ q1: ['o1'], q2: ['o3'] }); // local copy stays until the attempt ends
  });

  it('stops at the first network failure and resends later', async () => {
    const b = new AnswerBuffer(memoryKV());
    b.record('att1', 'q1', ['o1']);
    b.record('att1', 'q2', ['o2']);
    b.record('att1', 'q3', ['o3']);
    let online = false;
    const send = jest.fn(async (): Promise<SendResult> => (online ? 'ok' : 'retry'));
    expect(await b.flush(send)).toBe(3);
    expect(send).toHaveBeenCalledTimes(1); // did not hammer the server while offline
    online = true;
    expect(await b.flush(send)).toBe(0);
    expect(send).toHaveBeenCalledTimes(4);
  });

  it('treats a thrown sender as "retry"', async () => {
    const b = new AnswerBuffer(memoryKV());
    b.record('att1', 'q1', ['o1']);
    expect(await b.flush(async () => { throw new Error('offline'); })).toBe(1);
  });

  it('moves answers the server refused for good to the rejected list instead of dropping them silently', async () => {
    const b = new AnswerBuffer(memoryKV());
    b.record('att1', 'q1', ['o1'], 1);
    b.record('att1', 'q2', ['o2'], 2);
    const send = async (a: PendingAnswer): Promise<SendResult> => (a.questionId === 'q1' ? { rejected: 'TIME_EXPIRED' } : 'ok');
    expect(await b.flush(send)).toBe(0);
    expect(b.rejected('att1')).toEqual([{ questionId: 'q1', code: 'TIME_EXPIRED', ts: 1 }]);
    expect(b.answers('att1').q1).toEqual(['o1']); // the local copy is kept for the UI
  });

  it('a new answer to a refused question clears the refusal; clear() forgets refusals too', async () => {
    const b = new AnswerBuffer(memoryKV());
    b.record('att1', 'q1', ['o1'], 1);
    await b.flush(async () => ({ rejected: 'BAD_REQUEST' }));
    expect(b.rejected('att1')).toHaveLength(1);
    b.record('att1', 'q1', ['o2'], 2);
    expect(b.rejected('att1')).toEqual([]);
    await b.flush(async () => ({ rejected: 'BAD_REQUEST' }));
    b.clear('att1');
    expect(b.rejected('att1')).toEqual([]);
  });

  it('does not lose an answer changed while it was being sent', async () => {
    const b = new AnswerBuffer(memoryKV());
    b.record('att1', 'q1', ['old'], 1);
    const left = await b.flush(async () => {
      b.record('att1', 'q1', ['new'], 2); // student changed the answer meanwhile
      return 'ok';
    });
    expect(left).toBe(1);
    expect(b.pending()[0].answer).toEqual(['new']);
  });

  it('flushes only the given attempt and shares one run between concurrent calls', async () => {
    const b = new AnswerBuffer(memoryKV());
    b.record('att1', 'q1', ['a']);
    b.record('att2', 'q1', ['b']);
    const send = jest.fn(async (): Promise<SendResult> => 'ok');
    const [x, y] = await Promise.all([b.flush(send, 'att1'), b.flush(send, 'att1')]);
    expect(x).toBe(0);
    expect(y).toBe(0);
    expect(send).toHaveBeenCalledTimes(1);
    expect(b.pending()).toHaveLength(1);
  });

  it('an empty flush does not block later flushes (regression)', async () => {
    const b = new AnswerBuffer(memoryKV());
    const send = jest.fn(async (): Promise<SendResult> => 'ok');
    expect(await b.flush(send)).toBe(0);
    b.record('att1', 'q1', ['a']);
    expect(await b.flush(send)).toBe(0);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('clear() forgets an attempt', () => {
    const b = new AnswerBuffer(memoryKV());
    b.record('att1', 'q1', ['a']);
    b.record('att2', 'q1', ['b']);
    b.clear('att1');
    expect(b.answers('att1')).toEqual({});
    expect(b.pending().map((p) => p.attemptId)).toEqual(['att2']);
  });
});

describe('classifyAnswerError (POST .../answer failures)', () => {
  it('new server: TIME_EXPIRED code ends the attempt', () => {
    const e = parseApiError(409, { success: false, code: 'TIME_EXPIRED', message: 'Time is up' });
    expect(classifyAnswerError(e)).toEqual({ rejected: 'TIME_EXPIRED' });
    expect(isTimeExpiredError(e)).toBe(true);
    expect(endsAttempt('TIME_EXPIRED')).toBe(true);
  });

  it('old server: 400 "Time limit exceeded" is TIME_EXPIRED, 404 attempt closed is ATTEMPT_CLOSED', () => {
    expect(classifyAnswerError(parseApiError(400, { success: false, message: 'Time limit exceeded' }))).toEqual({ rejected: 'TIME_EXPIRED' });
    const closed = classifyAnswerError(parseApiError(404, { success: false, message: 'Attempt not found or already completed' }));
    expect(closed).toEqual({ rejected: 'ATTEMPT_CLOSED' });
    expect(endsAttempt('ATTEMPT_CLOSED')).toBe(true);
  });

  it('other 4xx are refusals with their code (not ending the attempt)', () => {
    const r = classifyAnswerError(parseApiError(400, { success: false, message: 'Question is not part of this attempt' }));
    expect(r).toEqual({ rejected: 'BAD_REQUEST' });
    expect(endsAttempt('BAD_REQUEST')).toBe(false);
  });

  it('network, 5xx, 429 and auth problems are retried', () => {
    expect(classifyAnswerError(new ApiError(0, 'NETWORK'))).toBe('retry');
    expect(classifyAnswerError(new ApiError(0, 'TIMEOUT'))).toBe('retry');
    expect(classifyAnswerError(parseApiError(502, null))).toBe('retry');
    expect(classifyAnswerError(parseApiError(429, null))).toBe('retry');
    expect(classifyAnswerError(new ApiError(401, 'SESSION_EXPIRED'))).toBe('retry');
    expect(classifyAnswerError(parseApiError(403, { code: 'PASSWORD_CHANGE_REQUIRED' }))).toBe('retry');
    expect(classifyAnswerError(new Error('boom'))).toBe('retry');
  });

  it('a TIME_EXPIRED flush leaves the answer in rejected() for the results screen', async () => {
    const b = new AnswerBuffer(memoryKV());
    b.record('att1', 'q2', ['late'], 5);
    const send = async (): Promise<SendResult> => classifyAnswerError(parseApiError(400, { code: 'TIME_EXPIRED' }));
    expect(await b.flush(send, 'att1')).toBe(0);
    expect(b.rejected('att1').map((r) => r.code)).toEqual(['TIME_EXPIRED']);
    expect(questionNumbers(['q1', 'q2', 'q3'], b.rejected('att1').map((r) => r.questionId))).toEqual([2]);
  });
});

describe('quiz timer from the server startedAt', () => {
  const startedAt = '2026-11-30T10:00:00.000Z';
  const at = (iso: string) => Date.parse(iso);

  it('counts down from the server start, not from when the screen opened', () => {
    expect(remainingSeconds(startedAt, 20, at('2026-11-30T10:00:00Z'))).toBe(1200);
    expect(remainingSeconds(startedAt, 20, at('2026-11-30T10:15:30Z'))).toBe(270);
  });

  it('never goes below zero', () => {
    expect(remainingSeconds(startedAt, 20, at('2026-11-30T11:00:00Z'))).toBe(0);
  });

  it('corrects a wrong phone clock with the server skew', () => {
    // phone is 2 minutes behind the server
    expect(remainingSeconds(startedAt, 10, at('2026-11-30T10:03:00Z'), 120_000)).toBe(300);
  });

  it('no limit -> null', () => {
    expect(remainingSeconds(startedAt, null, Date.now())).toBeNull();
    expect(remainingSeconds(startedAt, 0, Date.now())).toBeNull();
  });

  it('formats mm:ss', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(65)).toBe('1:05');
    expect(formatClock(1200)).toBe('20:00');
  });

  it('lists unanswered question numbers', () => {
    expect(unansweredNumbers(['a', 'b', 'c', 'd'], { a: ['x'], b: [], c: ['  '] })).toEqual([2, 3, 4]);
  });
});
