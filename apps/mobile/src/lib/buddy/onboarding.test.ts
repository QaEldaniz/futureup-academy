import { mobileTranslations } from '@shared/types/i18n';
import { onboardingSteps } from './onboarding';

describe('first-run tour', () => {
  it('has 6 steps and adapts to the feature flags', () => {
    const all = onboardingSteps({ habit: true, aiTutor: true });
    expect(all.map((s) => s.id)).toEqual(['tabs', 'lessons', 'assignments', 'quizzes', 'notifications', 'buddy']);
    expect(all[4].textKeys).toContain('mOnbHabitExtra');
    expect(all[5].textKeys).toEqual(['mOnbBuddyText']);
    const bare = onboardingSteps({ habit: false, aiTutor: false });
    expect(bare[4].textKeys).toEqual(['mOnbNotifText']);
    expect(bare[5].textKeys).toEqual(['mOnbBuddyNoAi']);
  });

  it('every text exists in the dictionary', () => {
    for (const s of onboardingSteps({ habit: true, aiTutor: true }).concat(onboardingSteps({ habit: false, aiTutor: false }))) {
      for (const k of [s.titleKey, ...s.textKeys]) expect([k, k in mobileTranslations]).toEqual([k, true]);
    }
  });
});
