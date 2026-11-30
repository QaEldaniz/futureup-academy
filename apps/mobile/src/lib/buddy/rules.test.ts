import { mobileTranslations } from '@shared/types/i18n';
import {
  blockedBy, commit, DAY, emptyMemory, evaluate, expirePending, firstNameOf, HOUR, LIMITS, MIN, normalizeMemory, reduce,
  SEC, type BuddyContext, type BuddyMemory,
} from './rules';

// Local time (the engine uses the phone's local clock): 30 Nov 2026
const at = (h: number, m = 0, day = 30) => new Date(2026, 10, day, h, m, 0).getTime();

function ctx(over: Partial<BuddyContext> = {}): BuddyContext {
  const now = over.now ?? at(15);
  return {
    now,
    muted: false,
    quizRunning: false,
    sessionStartedAt: now - 5 * MIN,
    previousVisitAt: now - 2 * HOUR,
    firstName: 'Aysel',
    current: null,
    resume: null,
    due: [],
    ...over,
  };
}

const lesson = { section: 'lesson' as const, courseId: 'c1', lessonId: 'l1', title: 'Variables' };
const asg = { section: 'assignment' as const, courseId: 'c1', assignmentId: 'a1', title: 'Homework 1' };

describe('buddy rules: gates', () => {
  it('stays silent in the first 20 s of a session', () => {
    const now = at(15);
    const c = ctx({ now, sessionStartedAt: now - 10 * SEC, current: { ...lesson, enteredAt: now - 9 * MIN } });
    expect(blockedBy(emptyMemory(), c)).toBe('grace');
    expect(evaluate(emptyMemory(), c)).toBeNull();
    expect(evaluate(emptyMemory(), { ...c, sessionStartedAt: now - 21 * SEC })?.rule).toBe('lessonLong');
  });

  it('never speaks while a quiz is running or on the quiz screen', () => {
    const m = reduce(emptyMemory(), { type: 'quizResult', at: at(15), attemptId: 'x', courseId: 'c1', score: 20, passed: false }, { firstName: 'A' });
    expect(evaluate(m, ctx({ quizRunning: true }))).toBeNull();
    expect(evaluate(m, ctx({ current: { section: 'quiz', enteredAt: at(14) } }))).toBeNull();
    expect(evaluate(m, ctx())?.rule).toBe('quizFail');
  });

  it('is silent when muted and inside the chat', () => {
    const c = ctx({ current: { ...lesson, enteredAt: at(15) - 9 * MIN } });
    expect(evaluate(emptyMemory(), { ...c, muted: true })).toBeNull();
    expect(evaluate(emptyMemory(), { ...c, current: { section: 'chat', enteredAt: at(14) } })).toBeNull();
  });

  it('keeps ≥ 10 min between bubbles', () => {
    const now = at(15);
    let m = emptyMemory();
    const b = evaluate(m, ctx({ now, current: { ...lesson, enteredAt: now - 9 * MIN } }))!;
    m = commit(m, b, now);
    const later = ctx({ now: now + 5 * MIN, current: { ...asg, enteredAt: now - 1 * MIN } });
    expect(blockedBy(m, later)).toBe('cooldown');
    expect(evaluate(m, later)).toBeNull();
    const after = ctx({ now: now + 10 * MIN, current: { ...asg, enteredAt: now } });
    expect(evaluate(m, after)?.rule).toBe('assignmentStuck');
  });

  it('shows at most 4 bubbles a day and starts again the next day', () => {
    let m = emptyMemory();
    for (let i = 0; i < 4; i++) {
      const now = at(10 + i);
      const c = ctx({ now, current: { ...lesson, lessonId: `l${i}`, enteredAt: now - 9 * MIN } });
      const b = evaluate(m, c);
      expect(b?.rule).toBe('lessonLong');
      m = commit(m, b!, now);
    }
    const fifth = ctx({ now: at(18), current: { ...lesson, lessonId: 'l9', enteredAt: at(18) - 9 * MIN } });
    expect(blockedBy(m, fifth)).toBe('dailyLimit');
    const nextDay = ctx({ now: at(15, 0, 31), current: { ...lesson, lessonId: "l9", enteredAt: at(15, 0, 31) - 9 * MIN } });
    expect(evaluate(m, nextDay)?.rule).toBe('lessonLong');
  });

  it('fires each rule once per its scope (lesson + day)', () => {
    const now = at(15);
    let m = emptyMemory();
    const c = ctx({ now, current: { ...lesson, enteredAt: now - 9 * MIN } });
    m = commit(m, evaluate(m, c)!, now);
    // same lesson, same day, after the cooldown: nothing
    expect(evaluate(m, { ...c, now: now + 30 * MIN })).toBeNull();
    // another lesson: allowed
    expect(evaluate(m, { ...c, now: now + 30 * MIN, current: { ...lesson, lessonId: 'l2', enteredAt: now + 20 * MIN } })?.rule).toBe('lessonLong');
    // same lesson the next day: allowed again
    expect(evaluate(m, { ...c, now: now + DAY, sessionStartedAt: now + DAY - 5 * MIN, previousVisitAt: now, current: { ...lesson, enteredAt: now + DAY - 9 * MIN } })?.rule).toBe('lessonLong');
  });

  it('drops a pending event bubble after its TTL', () => {
    const m = reduce(emptyMemory(), { type: 'quizResult', at: at(15), attemptId: 'x', courseId: 'c1', score: 20, passed: false }, { firstName: 'A' });
    expect(evaluate(m, ctx({ now: at(15) + 6 * MIN }))).toBeNull();
    expect(expirePending(m, at(15) + 6 * MIN).pending).toBeNull();
    expect(expirePending(m, at(15) + 1 * MIN).pending).not.toBeNull();
  });
});

describe('buddy rules: triggers', () => {
  it('comeback after ≥ 3 days with a deep link to the lesson', () => {
    const now = at(15);
    const resume = { courseId: 'c1', lessonId: 'l7', title: 'Loops' };
    const b = evaluate(emptyMemory(), ctx({ now, previousVisitAt: now - 3 * DAY - MIN, resume }));
    expect(b).toMatchObject({ rule: 'comeback', textKey: 'mBuddyComeback', params: { name: 'Aysel', title: 'Loops' } });
    expect(b!.actions[0]).toEqual({ kind: 'route', labelKey: 'mBuddyContinueLesson', route: '/course/c1/lesson/l7' });
    expect(evaluate(emptyMemory(), ctx({ now, previousVisitAt: now - 2 * DAY, resume }))?.rule).not.toBe('comeback');
    expect(evaluate(emptyMemory(), ctx({ now, previousVisitAt: null, resume }))).toBeNull(); // first visit ever: onboarding instead
  });

  it('comeback replaces the morning greeting of the same day', () => {
    const now = at(9);
    const resume = { courseId: 'c1', lessonId: 'l7', title: 'Loops' };
    const c = ctx({ now, sessionStartedAt: now - MIN, previousVisitAt: now - 5 * DAY, resume });
    let m = emptyMemory();
    const b = evaluate(m, c)!;
    expect(b.rule).toBe('comeback');
    m = commit(m, b, now);
    expect(evaluate(m, { ...c, now: now + 11 * MIN, sessionStartedAt: now + 10 * MIN })).toBeNull();
  });

  it('lesson ≥ 8 min opens the chat with the lesson context', () => {
    const now = at(15);
    expect(evaluate(emptyMemory(), ctx({ now, current: { ...lesson, enteredAt: now - 7 * MIN } }))).toBeNull();
    const b = evaluate(emptyMemory(), ctx({ now, current: { ...lesson, enteredAt: now - 8 * MIN } }))!;
    expect(b).toMatchObject({ rule: 'lessonLong', params: { title: 'Variables' } });
    expect(b.actions[0]).toMatchObject({ kind: 'chat', chat: { courseId: 'c1', lessonId: 'l1', prefillKey: 'mBuddyPrefillLesson' } });
  });

  it('two quick lesson leaves (< 60 s) in a day', () => {
    let m = emptyMemory();
    m = reduce(m, { type: 'leave', at: at(15), screen: lesson, durationMs: 30 * SEC }, { firstName: 'A' });
    expect(m.pending).toBeNull();
    m = reduce(m, { type: 'leave', at: at(15, 2), screen: { ...lesson, lessonId: 'l2' }, durationMs: 90 * SEC }, { firstName: 'A' });
    expect(m.pending).toBeNull(); // not quick
    m = reduce(m, { type: 'leave', at: at(15, 3), screen: { ...lesson, lessonId: 'l2' }, durationMs: 20 * SEC }, { firstName: 'A' });
    expect(m.pending?.rule).toBe('quickLeave');
    expect(evaluate(m, ctx({ now: at(15, 4) }))?.rule).toBe('quickLeave');
  });

  it('quick leaves of yesterday do not count', () => {
    let m = emptyMemory();
    m = reduce(m, { type: 'leave', at: at(15, 0, 29), screen: lesson, durationMs: 10 * SEC }, { firstName: 'A' });
    m = reduce(m, { type: 'leave', at: at(15), screen: lesson, durationMs: 10 * SEC }, { firstName: 'A' });
    expect(m.pending).toBeNull();
  });

  it('failed quiz offers to go over mistakes (chat, no answers in the context)', () => {
    const m = reduce(emptyMemory(), { type: 'quizResult', at: at(15), attemptId: 'att1', courseId: 'c1', title: 'Quiz 1', score: 42.4, passed: false }, { firstName: 'A' });
    const b = evaluate(m, ctx())!;
    expect(b).toMatchObject({ rule: 'quizFail', key: 'quizFail:att1', params: { score: 42, title: 'Quiz 1' } });
    expect(b.actions[0]).toEqual({ kind: 'chat', labelKey: 'mBuddyReviewMistakes', chat: { courseId: 'c1', prefillKey: 'mBuddyPrefillQuiz', prefillParams: { title: 'Quiz 1', score: 42 } } });
    // the same attempt never fires twice
    const shown = commit(m, b, at(15));
    const again = reduce(shown, { type: 'quizResult', at: at(16), attemptId: 'att1', courseId: 'c1', score: 42, passed: false }, { firstName: 'A' });
    expect(evaluate(again, ctx({ now: at(16) }))).toBeNull();
  });

  it('quiz ≥ 90 and passed → praise; pending manual grading → nothing', () => {
    const top = reduce(emptyMemory(), { type: 'quizResult', at: at(15), attemptId: 'a', courseId: 'c1', score: 95, passed: true }, { firstName: 'A' });
    expect(evaluate(top, ctx())?.rule).toBe('quizTop');
    const pass = reduce(emptyMemory(), { type: 'quizResult', at: at(15), attemptId: 'b', courseId: 'c1', score: 75, passed: true }, { firstName: 'A' });
    expect(pass.pending).toBeNull();
    const manual = reduce(emptyMemory(), { type: 'quizResult', at: at(15), attemptId: 'c', courseId: 'c1', score: null, passed: null }, { firstName: 'A' });
    expect(manual.pending).toBeNull();
  });

  it('assignment opened twice or open ≥ 5 min without submitting', () => {
    let m = emptyMemory();
    m = reduce(m, { type: 'enter', at: at(15), screen: asg }, { firstName: 'A' });
    expect(m.pending).toBeNull();
    m = reduce(m, { type: 'enter', at: at(15, 5), screen: asg }, { firstName: 'A' });
    expect(m.pending?.rule).toBe('assignmentStuck');
    expect(m.pending?.actions[0]).toMatchObject({ kind: 'chat', chat: { courseId: 'c1', assignmentId: 'a1' } });

    const now = at(16);
    expect(evaluate(emptyMemory(), ctx({ now, current: { ...asg, enteredAt: now - 4 * MIN } }))).toBeNull();
    expect(evaluate(emptyMemory(), ctx({ now, current: { ...asg, enteredAt: now - 5 * MIN } }))?.rule).toBe('assignmentStuck');
    // already submitted: silent
    expect(evaluate(emptyMemory(), ctx({ now, current: { ...asg, done: true, enteredAt: now - 6 * MIN } }))).toBeNull();
    expect(evaluate(emptyMemory(), ctx({ now, submitted: ['a1'], current: { ...asg, enteredAt: now - 6 * MIN } }))).toBeNull();
  });

  it('submitting clears the stuck counter and the pending bubble', () => {
    let m = emptyMemory();
    m = reduce(m, { type: 'enter', at: at(15), screen: asg }, { firstName: 'A' });
    m = reduce(m, { type: 'enter', at: at(15, 1), screen: asg }, { firstName: 'A' });
    m = reduce(m, { type: 'submitted', at: at(15, 2), assignmentId: 'a1' }, { firstName: 'A' });
    expect(m.pending).toBeNull();
    expect(m.assignmentOpens.a1).toBeUndefined();
  });

  it('due within 24 h and not submitted: one reminder per assignment', () => {
    const now = at(15);
    const due = [
      { assignmentId: 'a1', courseId: 'c1', title: 'HW', dueAt: now + 5 * HOUR },
      { assignmentId: 'a2', courseId: 'c1', title: 'Later', dueAt: now + 3 * DAY },
    ];
    let m = emptyMemory();
    const b = evaluate(m, ctx({ now, due }))!;
    expect(b).toMatchObject({ rule: 'dueSoon', key: 'dueSoon:a1', params: { hours: 5, title: 'HW' } });
    expect(b.actions[0]).toMatchObject({ kind: 'route', route: '/assignment/a1?courseId=c1' });
    m = commit(m, b, now);
    expect(evaluate(m, ctx({ now: now + 2 * HOUR, due }))).toBeNull();
    // overdue and far-away ones are ignored
    expect(evaluate(emptyMemory(), ctx({ now, due: [{ ...due[0], dueAt: now - HOUR }] }))).toBeNull();
    expect(evaluate(emptyMemory(), ctx({ now, due: [due[1]] }))).toBeNull();
    // submitted in this session
    expect(evaluate(emptyMemory(), ctx({ now, due, submitted: ['a1'] }))).toBeNull();
  });

  it('late evening long session: at most once a week', () => {
    const now = at(23, 30);
    const c = ctx({ now, sessionStartedAt: now - 25 * MIN });
    let m = emptyMemory();
    expect(evaluate(m, { ...c, sessionStartedAt: now - 10 * MIN })).toBeNull(); // short session
    expect(evaluate(m, { ...c, now: at(21), sessionStartedAt: at(21) - 25 * MIN })).toBeNull(); // not late
    const b = evaluate(m, c)!;
    expect(b.rule).toBe('lateNight');
    m = commit(m, b, now);
    const nextNight = at(23, 30) + 2 * DAY;
    expect(evaluate(m, { ...c, now: nextNight, previousVisitAt: nextNight - HOUR, sessionStartedAt: nextNight - 30 * MIN })).toBeNull();
    const nextWeek = at(23, 30) + 7 * DAY;
    expect(evaluate(m, { ...c, now: nextWeek, previousVisitAt: nextWeek - HOUR, sessionStartedAt: nextWeek - 30 * MIN })?.rule).toBe('lateNight');
  });

  it('morning: first open of the day with an open lesson or assignment', () => {
    const now = at(8, 30);
    const resume = { courseId: 'c1', lessonId: 'l3', title: 'Functions' };
    const yesterday = now - 14 * HOUR;
    const c = ctx({ now, sessionStartedAt: now - 30 * SEC, previousVisitAt: yesterday, resume });
    expect(evaluate(emptyMemory(), c)).toMatchObject({ rule: 'morning', textKey: 'mBuddyMorningLesson', params: { name: 'Aysel', title: 'Functions' } });
    // nothing to do -> silent
    expect(evaluate(emptyMemory(), { ...c, resume: null })).toBeNull();
    // only an assignment
    const due = [{ assignmentId: 'a1', courseId: 'c1', title: 'HW', dueAt: now + 3 * DAY }];
    expect(evaluate(emptyMemory(), { ...c, resume: null, due })).toMatchObject({ rule: 'morning', textKey: 'mBuddyMorningAssignment' });
    // already opened the app today
    expect(evaluate(emptyMemory(), { ...c, previousVisitAt: at(7) })).toBeNull();
    // afternoon
    expect(evaluate(emptyMemory(), { ...c, now: at(14), sessionStartedAt: at(14) - 30 * SEC })).toBeNull();
    // late in the session
    expect(evaluate(emptyMemory(), { ...c, sessionStartedAt: now - 10 * MIN })).toBeNull();
  });

  it('priority: an event bubble beats the condition rules', () => {
    const now = at(15);
    const m = reduce(emptyMemory(), { type: 'quizResult', at: now, attemptId: 'x', courseId: 'c1', score: 10, passed: false }, { firstName: 'A' });
    expect(evaluate(m, ctx({ now, current: { ...lesson, enteredAt: now - 9 * MIN } }))?.rule).toBe('quizFail');
  });
});

describe('buddy memory', () => {
  it('normalizes broken storage', () => {
    expect(normalizeMemory(null)).toEqual(emptyMemory());
    expect(normalizeMemory('x')).toEqual(emptyMemory());
    expect(normalizeMemory({ v: 2 })).toEqual(emptyMemory());
    const m: BuddyMemory = { ...emptyMemory(), lastShownAt: 5, fired: { a: 1 } };
    expect(normalizeMemory(JSON.parse(JSON.stringify(m)))).toEqual(m);
  });

  it('counts shown / accepted / dismissed locally', () => {
    let m = commit(emptyMemory(), { rule: 'lateNight', key: 'lateNight', textKey: 'x', params: {}, actions: [] }, at(23));
    m = reduce(m, { type: 'dismissed', at: at(23), rule: 'lateNight' }, { firstName: '' });
    m = reduce(m, { type: 'accepted', at: at(23), rule: 'lateNight' }, { firstName: '' });
    expect(m.stats.lateNight).toEqual({ shown: 1, accepted: 1, dismissed: 1 });
  });

  it('forgets once-keys after 30 days', () => {
    const m = commit({ ...emptyMemory(), fired: { old: at(15) - 31 * DAY, recent: at(15) - DAY } }, { rule: 'lateNight', key: 'lateNight', textKey: 'x', params: {}, actions: [] }, at(15));
    expect(Object.keys(m.fired).sort()).toEqual(['lateNight', 'recent']);
    expect(LIMITS.memoryTtlMs).toBe(30 * DAY);
  });

  it('first name', () => {
    expect(firstNameOf('  Aysel  Məmmədova ')).toBe('Aysel');
    expect(firstNameOf(null)).toBe('');
  });
});

describe('buddy texts', () => {
  it('every text / button / prefill key of every rule exists in az, ru, en', () => {
    const now = at(8, 30);
    const resume = { courseId: 'c1', lessonId: 'l1', title: 'L' };
    const due = [{ assignmentId: 'a9', courseId: 'c1', title: 'HW', dueAt: now + 3 * HOUR }];
    const A = { firstName: 'A' };
    const bubbles = [
      evaluate(emptyMemory(), ctx({ now, previousVisitAt: now - 4 * DAY, resume })),
      evaluate(emptyMemory(), ctx({ now, previousVisitAt: now - 4 * DAY })),
      evaluate(emptyMemory(), ctx({ now, sessionStartedAt: now - MIN, previousVisitAt: now - 12 * HOUR, resume })),
      evaluate(emptyMemory(), ctx({ now, sessionStartedAt: now - MIN, previousVisitAt: now - 12 * HOUR, due: [{ ...due[0], dueAt: now + 3 * DAY }] })),
      evaluate(emptyMemory(), ctx({ now: at(15), due: [{ ...due[0], dueAt: at(15) + 3 * HOUR }] })),
      evaluate(emptyMemory(), ctx({ current: { ...lesson, enteredAt: at(15) - 9 * MIN } })),
      evaluate(emptyMemory(), ctx({ current: { ...asg, enteredAt: at(15) - 6 * MIN } })),
      evaluate(emptyMemory(), ctx({ now: at(23, 30), sessionStartedAt: at(23, 30) - 30 * MIN })),
      reduce(reduce(emptyMemory(), { type: 'leave', at: at(15), screen: lesson, durationMs: 1 }, A), { type: 'leave', at: at(15), screen: lesson, durationMs: 1 }, A).pending,
      reduce(emptyMemory(), { type: 'quizResult', at: at(15), attemptId: 'x', courseId: 'c1', score: 10, passed: false }, A).pending,
      reduce(emptyMemory(), { type: 'quizResult', at: at(15), attemptId: 'x', score: 10, passed: false }, A).pending,
      reduce(emptyMemory(), { type: 'quizResult', at: at(15), attemptId: 'y', courseId: 'c1', score: 95, passed: true }, A).pending,
      reduce(emptyMemory(), { type: 'quizResult', at: at(15), attemptId: 'y', score: 95, passed: true }, A).pending,
    ];
    const rules = new Set(bubbles.map((b) => b?.rule));
    expect(rules.size).toBe(9);
    const keys = new Set<string>();
    for (const b of bubbles) {
      expect(b).not.toBeNull();
      keys.add(b!.textKey);
      for (const x of b!.actions) {
        keys.add(x.labelKey);
        if (x.kind === 'chat' && x.chat.prefillKey) keys.add(x.chat.prefillKey);
      }
    }
    const dict = mobileTranslations as Record<string, Record<string, string>>;
    for (const k of keys) expect([k, !!dict[k]?.az && !!dict[k]?.ru && !!dict[k]?.en]).toEqual([k, true]);
  });
});
