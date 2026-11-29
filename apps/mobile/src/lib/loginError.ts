/**
 * Login error -> translated text. Newer servers send stable `code`s (INVALID_CREDENTIALS,
 * ACCOUNT_LOCKED + minutes, ACCOUNT_INACTIVE, MOBILE_STUDENTS_ONLY, TOO_MANY_LOGIN_ATTEMPTS);
 * the old server is understood from its status and `message` (401 "Invalid credentials",
 * 423 "ACCOUNT_LOCKED:<min>", 403 "ACCOUNT_PENDING_APPROVAL", 429 without a code). The server's
 * English message itself is never shown. Pure function, unit-tested.
 */
import { isApiError } from './api/errors';

type T = (key: string, params?: Record<string, string | number>) => string;

export function loginErrorText(e: unknown, t: T): string {
  // session.signIn's NotStudentError (an old server issued tokens to a non-student)
  if (e instanceof Error && e.message === 'NOT_STUDENT') return t('mStudentsOnly');
  if (!isApiError(e)) return t('somethingWentWrong');
  if (e.isNetwork) return t('mOfflineText');
  switch (e.code) {
    case 'MOBILE_STUDENTS_ONLY':
      return t('mStudentsOnly');
    case 'ACCOUNT_LOCKED': {
      const min = e.meta.minutes;
      return typeof min === 'number' && min > 0 ? t('mAccountLocked', { min }) : t('mAccountLockedSoon');
    }
    case 'ACCOUNT_INACTIVE':
    case 'ACCOUNT_PENDING_APPROVAL':
      return t('mAccountPending');
    case 'TOO_MANY_LOGIN_ATTEMPTS':
    case 'RATE_LIMITED':
      return t('mTooManyAttempts');
    case 'INVALID_CREDENTIALS':
      return t('mInvalidCredentials');
  }
  if (e.status === 401) return t('mInvalidCredentials');
  if (e.status === 400) return t('mLoginRequired'); // e-mail or password missing
  if (e.status === 429) return t('mTooManyAttempts');
  if (e.status === 423) return t('mAccountLockedSoon');
  if (e.status === 403) return t('mAccountPending');
  if (e.status >= 500) return t('mTryAgainLater');
  return t('somethingWentWrong');
}
