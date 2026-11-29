import { lmsTranslations, mobileTranslations, translate, type LmsLocale } from '@shared/types/i18n';
import { ApiError, parseApiError } from './api/errors';
import {
  attemptStatusLabel, courseLevelLabel, enrollmentStatusLabel, ERROR_KEYS, errorKey, errorText, gradeTypeLabel,
} from './labels';

const tFor = (locale: LmsLocale) => (key: string, params?: Record<string, string | number>) =>
  translate([mobileTranslations, lmsTranslations], locale, key, params);
const ru = tFor('ru');
const az = tFor('az');

describe('labels for raw server values', () => {
  it('enrollment status never shows the raw enum', () => {
    expect(enrollmentStatusLabel('ACTIVE', ru)).toBe('Активный');
    expect(enrollmentStatusLabel('PAUSED', ru)).toBe('Приостановлен');
    expect(enrollmentStatusLabel('DROPPED', az)).toBe('Kursu tərk edib');
    expect(enrollmentStatusLabel('SOMETHING_NEW', ru)).toBe('Неактивный');
  });

  it('attempt status', () => {
    expect(attemptStatusLabel('TIMED_OUT', ru)).toBe('время вышло');
    expect(attemptStatusLabel('GRADED', az)).toBe('Qiymətləndirilib');
    expect(attemptStatusLabel('WHATEVER', ru)).toBe('Завершён');
  });

  it('course level and grade type', () => {
    expect(courseLevelLabel('BEGINNER', ru)).toBe('Начальный');
    expect(courseLevelLabel('UNKNOWN', ru)).toBe('');
    expect(gradeTypeLabel('EXAM', ru)).toBe('Экзамен');
    expect(gradeTypeLabel('NEW_KIND', ru)).toBe('Оценка');
  });
});

describe('error code mapping', () => {
  it('known codes map to translated texts, never to the server message', () => {
    const e = parseApiError(413, { success: false, code: 'FILE_TOO_LARGE', message: 'File too large' });
    expect(errorText(e, ru)).toBe('Файл больше 10 МБ');
    expect(errorText(parseApiError(400, { code: 'TIME_EXPIRED', message: 'Time is up' }), az)).toBe('Bu quiz üçün vaxt bitib.');
  });

  it('unknown 4xx -> the given generic fallback; 5xx -> try again later; network -> offline text', () => {
    expect(errorKey(parseApiError(400, { message: 'Some English text' }), 'asgSubmitFailed')).toBe('asgSubmitFailed');
    expect(errorKey(parseApiError(503, null))).toBe('mTryAgainLater');
    expect(errorKey(new ApiError(0, 'NETWORK'))).toBe('mOfflineText');
    expect(errorKey(new Error('x'))).toBe('somethingWentWrong');
    expect(errorText(parseApiError(400, { message: 'Bad thing happened' }), ru)).not.toMatch(/Bad thing/);
  });

  it('every mapped key exists in AZ, RU and EN', () => {
    for (const key of new Set(Object.values(ERROR_KEYS))) {
      for (const l of ['az', 'ru', 'en'] as LmsLocale[]) {
        expect(tFor(l)(key)).not.toBe(key);
      }
    }
  });
});
