/**
 * The app's API client instance + typed endpoint helpers. Endpoints are exactly the ones the
 * web LMS uses (apps/web/src/app/lms/student/**), plus the mobile contract endpoints
 * (docs/mobile/API-CONTRACT.md). Contract endpoints that the server may not have yet resolve
 * to `null` on 404 so the feature is simply hidden.
 */
import { API_URL, APP_VERSION } from '@/config';
import { getCurrentLocale } from '../i18n';
import { secureTokenStorage } from '../secureTokens';
import { createApiClient, type UploadFile } from './client';
import { isApiError } from './errors';
import type {
  AppConfig, AppNotification, CourseDetail, Enrollment, GamificationSummary, GradeItem, Habit,
  LessonDetail, LoginData, ProgressResponse, QuizAttemptsData, QuizResult, StartQuizData, StudentAssignment,
  StudentQuiz, StudentUser, Submission, TutorHistory,
} from './types';

type Listener = () => void;
const sessionExpiredListeners = new Set<Listener>();
const passwordChangeListeners = new Set<Listener>();

export const api = createApiClient({
  baseUrl: API_URL,
  appVersion: APP_VERSION,
  getLocale: getCurrentLocale,
  tokens: secureTokenStorage,
  onSessionExpired: () => sessionExpiredListeners.forEach((l) => l()),
  onPasswordChangeRequired: () => passwordChangeListeners.forEach((l) => l()),
});

export function onSessionExpired(l: Listener) {
  sessionExpiredListeners.add(l);
  return () => { sessionExpiredListeners.delete(l); };
}
export function onPasswordChangeRequired(l: Listener) {
  passwordChangeListeners.add(l);
  return () => { passwordChangeListeners.delete(l); };
}

/** null when the endpoint does not exist on this server yet (404). */
async function optional<T>(p: Promise<{ data: T }>): Promise<T | null> {
  try {
    return (await p).data;
  } catch (e) {
    if (isApiError(e) && e.status === 404) return null;
    throw e;
  }
}

const enc = encodeURIComponent;

export const endpoints = {
  // ── auth ───────────────────────────────────────────────
  login: (email: string, password: string) =>
    api.post<LoginData>('/api/auth/unified-login', { email, password }, { auth: false }).then((r) => r.data),
  logout: (refreshToken: string | null, deviceToken: string | null) =>
    api.post('/api/auth/logout', { refreshToken: refreshToken ?? undefined, deviceToken: deviceToken ?? undefined }, { timeoutMs: 5000 }),
  me: () => api.get<StudentUser>('/api/auth/me').then((r) => r.data),
  changePassword: (currentPassword: string, newPassword: string, refreshToken: string | null) =>
    api.post<{ mustChangePassword: boolean }>('/api/auth/change-password', {
      currentPassword, newPassword, refreshToken: refreshToken ?? undefined,
    }),
  forgotPassword: (email: string) => api.post('/api/auth/forgot-password', { email }, { auth: false }),
  resetPassword: (email: string, code: string, newPassword: string) =>
    api.post('/api/auth/reset-password', { email, code, newPassword }, { auth: false }),

  // ── app ────────────────────────────────────────────────
  appConfig: () => optional(api.get<AppConfig>('/api/app/config', { auth: false, timeoutMs: 6000 })),
  registerDevice: (body: { token: string; platform: 'ios' | 'android'; appVersion: string; locale: string }) =>
    optional(api.post('/api/devices', body)),
  unregisterDevice: (token: string) => optional(api.del(`/api/devices/${enc(token)}`)),
  deleteAccountRequest: (reason?: string) =>
    optional(api.post('/api/student/account/delete-request', reason ? { reason } : {})),

  // ── courses & lessons ─────────────────────────────────
  courses: () => api.get<Enrollment[]>('/api/student/courses').then((r) => r.data),
  course: (courseId: string) => api.get<CourseDetail>(`/api/student/courses/${enc(courseId)}`).then((r) => r.data),
  lesson: (courseId: string, lessonId: string) =>
    api.get<LessonDetail>(`/api/student/courses/${enc(courseId)}/lessons/${enc(lessonId)}`).then((r) => r.data),
  lessonProgress: (courseId: string, lessonId: string, status: 'IN_PROGRESS' | 'COMPLETED', timeSpentSec?: number) =>
    api.post<ProgressResponse>(`/api/student/courses/${enc(courseId)}/lessons/${enc(lessonId)}/progress`, { status, timeSpentSec })
      .then((r) => r.data),
  activityPing: (body: { activeSeconds: number; passiveSeconds: number; section: string; courseId?: string; lessonId?: string }) =>
    api.post('/api/student/activity/ping', body),

  // ── quizzes ───────────────────────────────────────────
  courseQuizzes: (courseId: string) =>
    api.get<StudentQuiz[]>(`/api/quizzes/student/courses/${enc(courseId)}`).then((r) => r.data),
  startQuiz: (courseId: string, quizId: string) =>
    api.post<StartQuizData>(`/api/quizzes/student/courses/${enc(courseId)}/${enc(quizId)}/start`, {}).then((r) => r.data),
  answerQuestion: (attemptId: string, questionId: string, answer: string[]) =>
    api.post(`/api/quizzes/student/attempts/${enc(attemptId)}/answer`, { questionId, answer }),
  completeQuiz: (attemptId: string) =>
    api.post<QuizResult>(`/api/quizzes/student/attempts/${enc(attemptId)}/complete`, {}).then((r) => r.data),
  quizResults: (attemptId: string) =>
    api.get<QuizResult>(`/api/quizzes/student/attempts/${enc(attemptId)}/results`).then((r) => r.data),
  /** My attempts of a quiz, newest first (contract endpoint; null on an older server). */
  quizAttempts: (quizId: string) =>
    optional(api.get<QuizAttemptsData>(`/api/quizzes/student/${enc(quizId)}/attempts`)),

  // ── assignments ───────────────────────────────────────
  myAssignments: (status?: 'pending' | 'submitted' | 'graded' | 'overdue') =>
    api.get<StudentAssignment[]>('/api/assignments/student/my', { query: { status } }).then((r) => r.data),
  courseAssignments: (courseId: string) =>
    api.get<StudentAssignment[]>(`/api/assignments/student/courses/${enc(courseId)}`).then((r) => r.data),
  assignment: (courseId: string, assignmentId: string) =>
    api.get<StudentAssignment>(`/api/assignments/student/courses/${enc(courseId)}/${enc(assignmentId)}`).then((r) => r.data),
  submitAssignment: (courseId: string, assignmentId: string, body: { fileUrl?: string; linkUrl?: string; text?: string }) =>
    api.post<Submission>(`/api/assignments/student/courses/${enc(courseId)}/${enc(assignmentId)}/submit`, body).then((r) => r.data),
  uploadFile: (file: UploadFile, onProgress?: (p: number) => void) =>
    api.upload<{ url: string; name: string; size: number; mimeType: string }>('/api/student/uploads', file, onProgress)
      .then((r) => r.data),

  // ── grades, notifications, gamification ───────────────
  grades: () => api.get<GradeItem[]>('/api/student/grades').then((r) => ({ items: r.data, average: (r.average as number | null) ?? null })),
  notifications: (page = 1) =>
    api.get<AppNotification[]>('/api/notifications', { query: { page, limit: 30 } })
      .then((r) => ({ items: r.data, unreadCount: Number(r.unreadCount ?? 0), totalPages: Number(r.totalPages ?? 1) })),
  unreadCount: () => api.get<{ count: number }>('/api/notifications/unread-count').then((r) => r.data.count),
  markRead: (id: string) => api.put(`/api/notifications/${enc(id)}/read`, {}),
  markAllRead: () => api.put('/api/notifications/read-all', {}),
  gamification: () => api.get<GamificationSummary>('/api/gamification/my/summary').then((r) => r.data),

  // ── AI tutor (the website's student endpoints, /api/ai-tutor) ─────
  /** Is the tutor switched on for this course (AiTutorConfig.isEnabled)? */
  tutorCheck: (courseId: string) =>
    api.get<{ enabled: boolean }>(`/api/ai-tutor/check/${enc(courseId)}`).then((r) => !!r.data?.enabled),
  /** Messages after the student's last "clear". */
  tutorHistory: (courseId: string) =>
    api.get<TutorHistory>(`/api/ai-tutor/history/${enc(courseId)}`).then((r) => r.data),
  tutorClear: (courseId: string) => api.del(`/api/ai-tutor/history/${enc(courseId)}`),

  // ── habit (contract M1-09) ────────────────────────────
  habit: () => optional(api.get<Habit>('/api/student/habit')),
  updateHabit: (body: Partial<Pick<Habit, 'dailyGoal' | 'timezone' | 'remindersEnabled' | 'preferredHour' | 'vacationUntil'>>) =>
    api.put<Habit>('/api/student/habit', body).then((r) => r.data),

  // ── FutureMart training stand (apps/api/src/routes/futuremart.routes.ts) ───
  futuremartLesson: (lessonId: string, locale: string) =>
    optional(api.get<{ enabled: boolean; configured: boolean; docsUrl?: string }>(`/api/futuremart/lessons/${enc(lessonId)}?locale=${enc(locale)}`)),
  futuremartSession: (courseId: string, locale: string) =>
    api.post<{ url: string; prodUrl: string; docsUrl: string }>('/api/futuremart/session', { courseId, locale }).then((r) => r.data),
  futuremartReset: (courseId: string) => api.post<{ ok: boolean }>('/api/futuremart/reset', { courseId }).then((r) => r.data),
};
