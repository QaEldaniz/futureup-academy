import { clearUserData, memoryKV } from '../kv';
import { emptyMemory } from './rules';
import { buddyStore, firstRun } from './store';

describe('first-run and buddy storage', () => {
  it('is per student and survives logout cleanup', () => {
    const s = memoryKV();
    expect(firstRun.welcomeDismissed('s1', s)).toBe(false);
    firstRun.dismissWelcome('s1', s);
    firstRun.markOnboardingSeen('s1', s);
    buddyStore.setMuted('s1', true, s);
    clearUserData(s);
    expect(firstRun.welcomeDismissed('s1', s)).toBe(true);
    expect(firstRun.onboardingSeen('s1', s)).toBe(true);
    expect(buddyStore.muted('s1', s)).toBe(true);
    // another student on the same phone
    expect(firstRun.welcomeDismissed('s2', s)).toBe(false);
    expect(firstRun.onboardingSeen('s2', s)).toBe(false);
    expect(buddyStore.muted('s2', s)).toBe(false);
  });

  it('memory round-trips and tolerates broken JSON', () => {
    const s = memoryKV();
    expect(buddyStore.loadMemory('s1', s)).toEqual(emptyMemory());
    buddyStore.saveMemory('s1', { ...emptyMemory(), lastShownAt: 42 }, s);
    expect(buddyStore.loadMemory('s1', s).lastShownAt).toBe(42);
    s.set('buddy.s1.memory', '{broken');
    expect(buddyStore.loadMemory('s1', s)).toEqual(emptyMemory());
  });
});
