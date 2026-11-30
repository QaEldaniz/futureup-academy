/**
 * Steps of the first-run tour ("how the app works"). Pure, unit-tested: the texts depend on the
 * feature flags (streak card only with the habit, AI chat only with the AI tutor).
 */
import type { Features } from '../features';

export interface OnboardingStep {
  id: 'tabs' | 'lessons' | 'assignments' | 'quizzes' | 'notifications' | 'buddy';
  icon: string;
  titleKey: string;
  textKeys: string[];
}

export function onboardingSteps(f: Pick<Features, 'habit' | 'aiTutor'>): OnboardingStep[] {
  return [
    { id: 'tabs', icon: 'apps-outline', titleKey: 'mOnbTabsTitle', textKeys: ['mOnbTabsText'] },
    { id: 'lessons', icon: 'book-outline', titleKey: 'mOnbLessonsTitle', textKeys: ['mOnbLessonsText'] },
    { id: 'assignments', icon: 'clipboard-outline', titleKey: 'mOnbAssignTitle', textKeys: ['mOnbAssignText'] },
    { id: 'quizzes', icon: 'help-circle-outline', titleKey: 'mOnbQuizTitle', textKeys: ['mOnbQuizText'] },
    { id: 'notifications', icon: 'notifications-outline', titleKey: 'mOnbNotifTitle', textKeys: f.habit ? ['mOnbNotifText', 'mOnbHabitExtra'] : ['mOnbNotifText'] },
    { id: 'buddy', icon: 'chatbubble-ellipses-outline', titleKey: 'mOnbBuddyTitle', textKeys: [f.aiTutor ? 'mOnbBuddyText' : 'mOnbBuddyNoAi'] },
  ];
}
