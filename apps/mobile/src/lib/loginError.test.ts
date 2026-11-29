import { lmsTranslations, mobileTranslations, translate } from '@shared/types/i18n';
import { ApiError, parseApiError } from './api/errors';
import { loginErrorText } from './loginError';

const ru = (key: string, params?: Record<string, string | number>) => translate([mobileTranslations, lmsTranslations], 'ru', key, params);
const az = (key: string, params?: Record<string, string | number>) => translate([mobileTranslations, lmsTranslations], 'az', key, params);
const err = (status: number, body: unknown) => parseApiError(status, body);

describe('login error texts', () => {
  describe('new server (stable codes)', () => {
    it('INVALID_CREDENTIALS', () => {
      expect(loginErrorText(err(401, { success: false, code: 'INVALID_CREDENTIALS', message: 'Invalid credentials' }), ru)).toBe('Неверный e-mail или пароль');
    });

    it('ACCOUNT_LOCKED with minutes in a field, in data, in the code or in the message', () => {
      const want = 'Слишком много неудачных попыток. Повторите через 7 мин.';
      expect(loginErrorText(err(423, { code: 'ACCOUNT_LOCKED', minutes: 7 }), ru)).toBe(want);
      expect(loginErrorText(err(423, { code: 'ACCOUNT_LOCKED', minutesRemaining: '7' }), ru)).toBe(want);
      expect(loginErrorText(err(423, { code: 'ACCOUNT_LOCKED', data: { minutes: 7 } }), ru)).toBe(want);
      expect(loginErrorText(err(423, { code: 'ACCOUNT_LOCKED:7' }), ru)).toBe(want);
      expect(loginErrorText(err(423, { code: 'ACCOUNT_LOCKED', message: 'ACCOUNT_LOCKED:7' }), ru)).toBe(want);
    });

    it('ACCOUNT_LOCKED without minutes', () => {
      expect(loginErrorText(err(423, { code: 'ACCOUNT_LOCKED', message: 'Account locked' }), ru)).toMatch(/на несколько минут/);
    });

    it('ACCOUNT_INACTIVE, MOBILE_STUDENTS_ONLY, TOO_MANY_LOGIN_ATTEMPTS', () => {
      expect(loginErrorText(err(403, { code: 'ACCOUNT_INACTIVE' }), az)).toBe('Hesabınız hələ aktiv deyil. Məktəblə əlaqə saxlayın.');
      expect(loginErrorText(err(403, { code: 'MOBILE_STUDENTS_ONLY' }), ru)).toMatch(/только для студентов/);
      expect(loginErrorText(err(429, { code: 'TOO_MANY_LOGIN_ATTEMPTS', message: 'Too many login attempts' }), ru)).toBe('Слишком много попыток. Подождите минуту.');
    });
  });

  describe('old server (status + message)', () => {
    it('401 "Invalid credentials"', () => {
      expect(loginErrorText(err(401, { success: false, message: 'Invalid credentials' }), ru)).toBe('Неверный e-mail или пароль');
    });
    it('423 "ACCOUNT_LOCKED:12"', () => {
      expect(loginErrorText(err(423, { success: false, message: 'ACCOUNT_LOCKED:12' }), ru)).toBe('Слишком много неудачных попыток. Повторите через 12 мин.');
    });
    it('403 "ACCOUNT_PENDING_APPROVAL"', () => {
      expect(loginErrorText(err(403, { success: false, message: 'ACCOUNT_PENDING_APPROVAL' }), ru)).toBe('Аккаунт ещё не активен. Обратитесь в школу.');
    });
    it('429 without a code (IP limit)', () => {
      expect(loginErrorText(err(429, { message: 'Rate limit exceeded, retry in 1 minute' }), ru)).toBe('Слишком много попыток. Подождите минуту.');
    });
    it('a non-student got tokens (NotStudentError)', () => {
      expect(loginErrorText(new Error('NOT_STUDENT'), ru)).toMatch(/только для студентов/);
    });
  });

  it('network / server errors / unknown codes never show the server message', () => {
    expect(loginErrorText(new ApiError(0, 'NETWORK'), ru)).toMatch(/Проверьте подключение/);
    expect(loginErrorText(err(500, { message: 'Internal Server Error' }), ru)).toBe('Попробуйте ещё раз чуть позже.');
    expect(loginErrorText(err(418, { code: 'SOMETHING_NEW', message: 'English text' }), ru)).not.toMatch(/English/);
  });
});
