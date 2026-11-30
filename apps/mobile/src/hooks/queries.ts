import { useQuery } from '@tanstack/react-query';
import { endpoints } from '@/lib/api';

export const qk = {
  courses: ['courses'] as const,
  course: (id: string) => ['course', id] as const,
  lesson: (c: string, l: string) => ['lesson', c, l] as const,
  quizzes: (c: string) => ['quizzes', c] as const,
  courseAssignments: (c: string) => ['assignments', 'course', c] as const,
  myAssignments: ['assignments', 'my'] as const,
  assignment: (id: string) => ['assignment', id] as const,
  grades: ['grades'] as const,
  notifications: ['notifications'] as const,
  unread: ['notifications', 'unread'] as const,
  habit: ['habit'] as const,
  gamification: ['gamification'] as const,
  results: (id: string) => ['results', id] as const,
  quizAttempts: (quizId: string) => ['quizzes', 'attempts', quizId] as const,
};

export const useCourses = () => useQuery({ queryKey: qk.courses, queryFn: endpoints.courses });
export const useHabit = () => useQuery({ queryKey: qk.habit, queryFn: endpoints.habit, staleTime: 60_000 });
export const useUnreadCount = () => useQuery({ queryKey: qk.unread, queryFn: endpoints.unreadCount, refetchInterval: 60_000 });
export const useMyAssignments = () => useQuery({ queryKey: qk.myAssignments, queryFn: () => endpoints.myAssignments() });
