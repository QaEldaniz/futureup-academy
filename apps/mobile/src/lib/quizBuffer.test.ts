import { memoryKV } from './kv';
import { AnswerBuffer, formatClock, remainingSeconds, unansweredNumbers, type PendingAnswer, type SendResult } from './quizBuffer';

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

  it('drops answers the server rejected for good (attempt closed / time over)', async () => {
    const b = new AnswerBuffer(memoryKV());
    b.record('att1', 'q1', ['o1']);
    b.record('att1', 'q2', ['o2']);
    expect(await b.flush(async (a) => (a.questionId === 'q1' ? 'drop' : 'ok'))).toBe(0);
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
