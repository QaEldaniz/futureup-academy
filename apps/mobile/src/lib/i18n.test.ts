import { lmsTranslations, localizedField, mobileTranslations, translate } from '@shared/types/i18n';

describe('shared i18n', () => {
  it('every mobile text exists in AZ, RU and EN', () => {
    for (const [key, entry] of Object.entries(mobileTranslations)) {
      for (const l of ['az', 'ru', 'en'] as const) {
        expect([key, l, (entry[l] ?? '').trim().length > 0]).toEqual([key, l, true]);
      }
    }
  });

  it('mobile keys do not shadow website keys', () => {
    const clash = Object.keys(mobileTranslations).filter((k) => k in lmsTranslations);
    expect(clash).toEqual([]);
  });

  it('translates with params and falls back to the key', () => {
    const dicts = [mobileTranslations, lmsTranslations];
    expect(translate(dicts, 'ru', 'mAccountLocked', { min: 5 })).toBe('Слишком много неудачных попыток. Повторите через 5 мин.');
    expect(translate(dicts, 'az', 'navMyCourses')).toBe('Kurslarım');
    expect(translate(dicts, 'en', 'no.such.key')).toBe('no.such.key');
  });

  it('picks localized DB fields with fallbacks', () => {
    const item = { titleAz: 'Az', titleRu: '', titleEn: 'En' };
    expect(localizedField(item, 'title', 'az')).toBe('Az');
    expect(localizedField(item, 'title', 'ru')).toBe('En');
    expect(localizedField(null, 'title', 'en')).toBe('—');
  });
});
