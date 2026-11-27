import type { Metadata } from 'next';
import { CurrencyConverter } from './CurrencyConverter';

// Учебный стенд для QA-студентов FutureUp: в конвертере НАМЕРЕННО заложены баги.
// Не исправлять! Ключ с ответами хранится у преподавателя (вне репозитория).
export const metadata: Metadata = {
  title: 'Конвертер валют — учебный стенд FutureUp',
  description: 'Учебный стенд для практики ручного тестирования. Курсы валют демонстрационные.',
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
};

export default function CurrencyConverterSandboxPage() {
  return <CurrencyConverter />;
}
