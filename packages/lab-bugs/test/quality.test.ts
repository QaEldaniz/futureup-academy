import { describe, expect, it } from 'vitest';
import { reportQuality } from '../src/index.js';

describe('reportQuality', () => {
  it('gives a high score to a complete report', () => {
    const r = reportQuality({
      title: 'Корзина: промокод FIRST10 применяется повторно после отмены первого заказа',
      steps: '1. Войти как test1@mail.az\n2. Добавить товар FM-1042 и применить FIRST10\n3. Оформить и отменить заказ\n4. Снова применить FIRST10',
      expected: 'Промокод отклонён (REQ-PROMO-3): действует только на первый заказ',
      actual: 'Промокод принят, скидка 10% (2,30 ₼) применилась ко второму заказу',
      environment: 'stage, Chrome 131, macOS 15',
      build: '1.1',
      severity: 'Major',
      priority: 'High',
    });
    expect(r.score).toBe(100);
    expect(r.criteria.every((c) => c.feedback.length === 0)).toBe(true);
    expect(r.summary).toMatch(/Отличный/);
  });

  it('explains every lost point for a poor report, in Russian', () => {
    const r = reportQuality({ title: 'Не работает', steps: 'нажал', expected: '', actual: 'ошибка' });
    expect(r.score).toBeLessThan(25);
    const byId = Object.fromEntries(r.criteria.map((c) => [c.id, c]));
    expect(byId.title.feedback.join(' ')).toMatch(/ничего не говорит/);
    expect(byId.steps.feedback.join(' ')).toMatch(/Пронумеруйте|мало/);
    expect(byId.expected.feedback.join(' ')).toMatch(/Нет ожидаемого/);
    expect(byId.environment.feedback.join(' ')).toMatch(/окружение/);
    expect(byId.severity_priority.feedback.join(' ')).toMatch(/серьёзность/);
  });

  it('penalises actual == expected', () => {
    const r = reportQuality({
      title: 'Каталог: фильтр цены при значении 10',
      steps: ['Открыть каталог', 'Ввести цену до 10'],
      expected: 'Показаны товары до 10 манат',
      actual: 'Показаны товары до 10 манат',
    });
    const actual = r.criteria.find((c) => c.id === 'actual')!;
    expect(actual.score).toBe(4);
    expect(actual.feedback[0]).toMatch(/совпадает/);
  });

  it('validates severity and priority values', () => {
    const r = reportQuality({ title: 'x', severity: 'Очень плохо', priority: 'low' });
    const sp = r.criteria.find((c) => c.id === 'severity_priority')!;
    expect(sp.score).toBe(5);
    expect(sp.feedback[0]).toMatch(/Неизвестная серьёзность/);
  });
});
