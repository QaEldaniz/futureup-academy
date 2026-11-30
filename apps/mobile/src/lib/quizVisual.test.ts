import {
  answerStats, formatDuration, historyPoints, markFreshResult, optionLetter, progressSegments, scoreTier, takeFreshResult,
} from './quizVisual';

describe('quizVisual', () => {
  it('letters options A, B, C … and numbers past Z', () => {
    expect([0, 1, 3, 25].map(optionLetter)).toEqual(['A', 'B', 'D', 'Z']);
    expect(optionLetter(26)).toBe('27');
  });

  it('marks progress segments', () => {
    const answered = new Set(['a', 'c']);
    expect(progressSegments(['a', 'b', 'c', 'd'], 1, (id) => answered.has(id), (id) => id === 'c'))
      .toEqual(['answered', 'current', 'refused', 'empty']);
  });

  it('picks the emoji tier', () => {
    expect(scoreTier(95, true)?.emoji).toBe('🏆');
    expect(scoreTier(90, null, null)?.emoji).toBe('🏆');
    expect(scoreTier(80, true)?.emoji).toBe('🎉');
    expect(scoreTier(70, undefined, null)?.emoji).toBe('🎉'); // default pass mark 70
    expect(scoreTier(69, undefined, null)?.emoji).toBe('💪');
    expect(scoreTier(55, undefined, 50)?.emoji).toBe('🎉'); // the quiz pass mark wins over 70
    expect(scoreTier(92, false)?.emoji).toBe('💪'); // high score but not passed (pass mark 95)
    expect(scoreTier(50, false)?.emoji).toBe('💪');
    expect(scoreTier(49, false)?.emoji).toBe('📚');
    expect(scoreTier(0)?.key).toBe('study');
    expect(scoreTier(null)).toBeNull();
    expect(scoreTier(NaN)).toBeNull();
  });

  it('counts answers', () => {
    expect(answerStats([{ isCorrect: true }, { isCorrect: false }, { isCorrect: null }, { isCorrect: true }]))
      .toEqual({ correct: 2, wrong: 1, pending: 1, total: 4 });
    expect(answerStats(undefined)).toEqual({ correct: 0, wrong: 0, pending: 0, total: 0 });
  });

  it('formats durations', () => {
    expect(formatDuration(245)).toBe('4m 05s');
    expect(formatDuration(45)).toBe('45s');
    expect(formatDuration(null)).toBeNull();
  });

  it('builds the history chart points (last 10, oldest first, scored only)', () => {
    const attempts = Array.from({ length: 13 }, (_, i) => ({
      id: `a${i}`, score: i * 10, status: 'COMPLETED', startedAt: new Date(2026, 0, i + 1).toISOString(),
    })).reverse(); // newest first, like the API
    attempts.push({ id: 'open', score: null as unknown as number, status: 'IN_PROGRESS', startedAt: new Date(2026, 1, 1).toISOString() });
    const pts = historyPoints(attempts, 'a12');
    expect(pts).toHaveLength(10);
    expect(pts[0].id).toBe('a3');
    expect(pts[9]).toEqual({ id: 'a12', score: 100, current: true }); // 120 clamped to 100
    expect(historyPoints(null)).toEqual([]);
  });

  it('plays the celebration once per fresh attempt', () => {
    markFreshResult('x');
    expect(takeFreshResult('x')).toBe(true);
    expect(takeFreshResult('x')).toBe(false);
    expect(takeFreshResult(undefined)).toBe(false);
  });
});
