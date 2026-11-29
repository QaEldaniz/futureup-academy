import { saveDraft } from './drafts';
import { kv, memoryKV, setKV } from './kv';
import { AnswerBuffer } from './quizBuffer';
import { hasUnsentWork, unsentWork } from './unsentWork';

describe('unsent local work (lock screen "Sign in with password")', () => {
  beforeEach(() => setKV(memoryKV()));

  it('nothing local -> no warning', () => {
    expect(hasUnsentWork(unsentWork())).toBe(false);
  });

  it('counts quiz answers still queued and assignment drafts', () => {
    const b = new AnswerBuffer(kv());
    b.record('att1', 'q1', ['a']);
    b.record('att1', 'q2', ['b']);
    saveDraft('asg1', { text: 'my answer', linkUrl: '', fileUrl: '', fileName: '' });
    kv().set('settings.locale', 'ru'); // settings are not work
    const w = unsentWork();
    expect(w).toEqual({ quizAnswers: 2, drafts: 1 });
    expect(hasUnsentWork(w)).toBe(true);
  });

  it('answers already accepted by the server do not count', async () => {
    const b = new AnswerBuffer(kv());
    b.record('att1', 'q1', ['a']);
    await b.flush(async () => 'ok');
    expect(unsentWork().quizAnswers).toBe(0);
  });
});
