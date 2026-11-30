import { describe, expect, it } from 'vitest';
import { analyze, fold, loadCatalog, matchReport, SAMPLE_CATALOG_PATH, stem } from '../src/index.js';

const catalog = loadCatalog(SAMPLE_CATALOG_PATH);
const R11 = catalog.bugs.map((b) => b.id); // release 1.1: all 5 sample bugs
const R10 = R11.filter((id) => id !== 'BUG-CART-07');

describe('text normalisation', () => {
  it('folds Azerbaijani letters and ё', () => {
    expect(fold('Çatdırılma ŞƏHƏR Ödəniş ğ İş ёлка')).toBe('catdirilma seher odenis g is елка');
  });
  it('stems ru/az/en word forms to the same key', () => {
    expect(stem(fold('заказа'))).toBe(stem(fold('заказы')));
    expect(stem(fold('sifarişlər'))).toBe(stem(fold('sifarişdən')));
    expect(stem('cancelled')).toBe(stem('cancelling'));
  });
  it('extracts amounts and promo codes as strong signals, ignores requirement ids', () => {
    const a = analyze('Промокод first10 даёт скидку 10,50 ₼ при заказе от 30 AZN (PROMO-5, MSG-24)');
    expect(a.strong.has('promo:FIRST10')).toBe(true);
    expect(a.strong.has('num:10.5')).toBe(true);
    expect(a.strong.has('num:30')).toBe(true);
    expect(a.strong.has('num:5')).toBe(false);
    expect(a.strong.has('num:24')).toBe(false);
  });
});

describe('matchReport', () => {
  it('finds BUG-CART-07 from a good Russian report', () => {
    const r = matchReport(
      {
        title: 'Корзина: FIRST10 применяется ко второму заказу, хотя у покупателя уже есть доставленный заказ',
        steps: ['1. Войти как Leyla Həsənova (заказ доставлен 5 дней назад)', '2. Добавить FM-1015 (21,00 ₼)', '3. Применить FIRST10'],
        expected: 'Ошибка «Промокод действует только на первый заказ», скидки нет',
        actual: 'Скидка 2,10 ₼ применилась, заказ оформлен',
        module: 'M3',
      },
      catalog,
      { activeIds: R11 },
    );
    expect(r.verdict).toBe('found');
    expect(r.bugId).toBe('BUG-CART-07');
    expect(r.score).toBeGreaterThanOrEqual(0.45);
  });

  it('finds BUG-CAT-02 from an Azerbaijani report', () => {
    const r = matchReport(
      {
        title: 'Kataloq: qiymət filtri «10-a qədər» olduqda 10,50 ₼ qiymətli Çay qaşığı dəsti göstərilir',
        steps: '1. Kataloqu aç\n2. Qiymət filtri: maksimum 10\n3. Tətbiq et',
        expected: 'Yalnız 10,00 ₼ və daha ucuz məhsullar',
        actual: 'Çay qaşığı dəsti 10,50 ₼ siyahıdadır',
      },
      catalog,
      { activeIds: R10 },
    );
    expect(r.verdict).toBe('found');
    expect(r.bugId).toBe('BUG-CAT-02');
  });

  it('finds BUG-CAT-07 from an English report', () => {
    const r = matchReport(
      {
        title: 'Catalog: sort by price "cheapest first" shows 18.00 before 2.35 (string sort)',
        steps: ['Open catalog Ərzaq', 'Choose sort "Cheapest first"', 'Compare prices'],
        expected: 'Prices ascending: 2.35, 4.85, 6.40, 7.35, 18.00',
        actual: 'Order is 18.00, 2.35, 21.00, 4.85 — wrong order',
      },
      catalog,
      { activeIds: R10 },
    );
    expect(r.verdict).toBe('found');
    expect(r.bugId).toBe('BUG-CAT-07');
  });

  it('marks a repeated finding as duplicate', () => {
    const r = matchReport(
      {
        title: 'Фильтр «Цена до 10» показывает товар за 10,50 ₼',
        steps: ['1. Открыть каталог', '2. Указать цену до 10', '3. Применить'],
        expected: 'Только товары дешевле или равные 10 ₼',
        actual: 'Есть товар Çay qaşığı dəsti за 10,50 ₼ — дороже указанной суммы',
      },
      catalog,
      { activeIds: R10, alreadyFoundIds: ['BUG-CAT-02'] },
    );
    expect(r.verdict).toBe('duplicate');
    expect(r.bugId).toBe('BUG-CAT-02');
  });

  it('recognises a documented look-alike as not_a_bug', () => {
    const r = matchReport(
      {
        title: 'Отмена заказа в статусе «Оплачен» доступна',
        steps: ['1. Оформить и оплатить заказ', '2. Открыть заказ в статусе «Оплачен»', '3. Нажать «Отменить заказ»'],
        expected: 'Отменить оплаченный заказ нельзя',
        actual: 'Заказ отменён',
      },
      catalog,
      { activeIds: R10 },
    );
    expect(r.verdict).toBe('not_a_bug');
    expect(r.bugId).toBe('BUG-ORD-01');
  });

  it('returns unknown for an unrelated or vague report', () => {
    const vague = matchReport({ title: 'Не работает', steps: 'зашёл', expected: 'работает', actual: 'не работает' }, catalog, {
      activeIds: R11,
    });
    expect(vague.verdict).toBe('unknown');

    const unrelated = matchReport(
      {
        title: 'Профиль: аватар не загружается при размере файла 6 МБ',
        steps: ['1. Открыть профиль', '2. Загрузить фото 6 МБ'],
        expected: 'Фото загружено',
        actual: 'Бесконечный лоадер',
      },
      catalog,
      { activeIds: R11 },
    );
    expect(unrelated.verdict).toBe('unknown');
  });

  it('does not credit a bug that is not active in the student release', () => {
    const r = matchReport(
      {
        title: 'FIRST10 применяется ко второму заказу покупателя с доставленным заказом',
        steps: ['1. Войти как Leyla', '2. Добавить товар', '3. Применить FIRST10'],
        expected: 'Промокод только на первый заказ',
        actual: 'Скидка применилась ко второму заказу',
      },
      catalog,
      { activeIds: R10 }, // release 1.0: BUG-CART-07 appears only in 1.1
    );
    expect(r.verdict).toBe('unknown');
    expect(r.candidates[0].bugId).toBe('BUG-CART-07');
    expect(r.reasons.join(' ')).toMatch(/не активен/);
  });

  it('is deterministic and uses the module hint', () => {
    const report = {
      title: 'Бесплатная доставка при товарах на 28,17 ₼ после скидки FIRST10 — порог 30 ₼ считается до скидки',
      steps: ['1. FM-1001 + FM-1002, подытог 31,30 ₼', '2. Промокод FIRST10', '3. Адрес в Nəsimi'],
      expected: 'Доставка 3,00 ₼',
      actual: 'Доставка 0,00 ₼',
      module: 'M3',
    };
    const a = matchReport(report, catalog, { activeIds: R10 });
    const b = matchReport(report, catalog, { activeIds: R10 });
    expect(a).toEqual(b);
    expect(a.verdict).toBe('found');
    expect(a.bugId).toBe('BUG-CART-05');
  });
});
