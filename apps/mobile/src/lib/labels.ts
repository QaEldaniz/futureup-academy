/**
 * Translated labels for raw server values. Screens never show a server enum (ACTIVE, TIMED_OUT,
 * BEGINNER...) or an English server `message` as is: known values / `code`s map to dictionary
 * keys, everything else to a generic translated text. Pure functions, unit-tested.
 */
import { isApiError } from './api/errors';

type T = (key: string, params?: Record<string, string | number>) => string;

/** Enrollment status (Prisma EnrollmentStatus + values older data may still carry). */
export function enrollmentStatusLabel(status: string | null | undefined, t: T): string {
  switch (status) {
    case 'ACTIVE': return t('statusActive');
    case 'COMPLETED': return t('statusCompleted');
    case 'PAUSED': return t('mStatusPaused');
    case 'DROPPED':
    case 'CANCELLED': return t('mStatusDropped');
    default: return t('statusInactive');
  }
}

/** Quiz attempt status (Prisma AttemptStatus). */
export function attemptStatusLabel(status: string | null | undefined, t: T): string {
  switch (status) {
    case 'IN_PROGRESS': return t('statusInProgress');
    case 'GRADED': return t('statusGraded');
    case 'TIMED_OUT': return t('mStatusTimedOut');
    default: return t('statusCompleted');
  }
}

/** Course level (Prisma Level). Unknown values are hidden (empty string). */
export function courseLevelLabel(level: string | null | undefined, t: T): string {
  switch (level) {
    case 'BEGINNER': return t('mLevelBeginner');
    case 'INTERMEDIATE': return t('mLevelIntermediate');
    case 'ADVANCED': return t('mLevelAdvanced');
    default: return '';
  }
}

/** Grade type (Prisma GradeType); an unknown type gets a neutral label instead of its raw key. */
export function gradeTypeLabel(type: string | null | undefined, t: T): string {
  const key = `gradeType_${type ?? ''}`;
  const text = t(key);
  return text === key ? t('mGradeOther') : text;
}

/** Server `code`s (contract v1.2 + generic codes from errors.ts) -> dictionary keys. */
export const ERROR_KEYS: Record<string, string> = {
  // transport / generic
  NETWORK: 'mOfflineText',
  TIMEOUT: 'mOfflineText',
  RATE_LIMITED: 'mTooManyRequests',
  LOCKED_CONTENT: 'lessonLockedText',
  VIEW_AS_FORBIDDEN: 'mViewAsForbidden',
  // assignments & uploads
  EMPTY: 'provideAtLeastOne',
  INVALID_URL: 'asgInvalidUrl',
  ALREADY_GRADED: 'asgAlreadyGraded',
  FILE_TOO_LARGE: 'mFileTooLarge',
  FILE_TYPE_NOT_ALLOWED: 'mFileTypeNotAllowed',
  FILE_EMPTY: 'mFileEmpty',
  NO_FILE: 'mUploadFailed',
  UPLOAD_FAILED: 'mUploadFailed',
  UPLOAD_NOT_CONFIGURED: 'mUploadUnavailable',
  FILE_NOT_OWNED: 'mFileNotOwned',
  // quiz
  TIME_EXPIRED: 'mQuizTimeExpired',
  // habit
  INVALID_DAILY_GOAL: 'mTryAgainLater',
  INVALID_TIMEZONE: 'mInvalidTimezone',
  INVALID_VACATION_UNTIL: 'mInvalidVacation',
  INVALID_PREFERRED_HOUR: 'mTryAgainLater',
  // login (lib/loginError.ts adds minutes for ACCOUNT_LOCKED)
  INVALID_CREDENTIALS: 'mInvalidCredentials',
  ACCOUNT_INACTIVE: 'mAccountPending',
  ACCOUNT_PENDING_APPROVAL: 'mAccountPending',
  MOBILE_STUDENTS_ONLY: 'mStudentsOnly',
  TOO_MANY_LOGIN_ATTEMPTS: 'mTooManyAttempts',
  // password
  INVALID_CURRENT_PASSWORD: 'cpErrInvalidCurrent',
  PASSWORD_SAME_AS_CURRENT: 'cpErrSame',
  PASSWORD_REQUIRED: 'cpErrRequired',
  PASSWORD_TOO_SHORT: 'cpErrWeak',
  PASSWORD_TOO_LONG: 'cpErrWeak',
  PASSWORD_NEEDS_LETTER: 'cpErrWeak',
  PASSWORD_NEEDS_DIGIT: 'cpErrWeak',
};

/** Dictionary key for an error: its known `code`, else `fallbackKey` (a generic translated text). */
export function errorKey(e: unknown, fallbackKey = 'somethingWentWrong'): string {
  if (!isApiError(e)) return fallbackKey;
  return ERROR_KEYS[e.code] ?? (e.status >= 500 ? 'mTryAgainLater' : fallbackKey);
}

/** Translated text for an error; never the server's own `message`. */
export function errorText(e: unknown, t: T, fallbackKey?: string): string {
  return t(errorKey(e, fallbackKey));
}
