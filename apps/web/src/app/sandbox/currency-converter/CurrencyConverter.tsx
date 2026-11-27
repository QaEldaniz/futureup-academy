'use client';

// Учебный стенд FutureUp для практики тестирования.
// Код содержит НАМЕРЕННЫЕ дефекты — не исправлять (см. ключ у преподавателя).

import { useEffect, useState } from 'react';

type Currency = 'AZN' | 'USD' | 'EUR' | 'RUB' | 'TRY' | 'GBP';

const CURRENCIES: { code: Currency; name: string }[] = [
  { code: 'AZN', name: 'Азербайджанский манат' },
  { code: 'USD', name: 'Доллар США' },
  { code: 'EUR', name: 'Евро' },
  { code: 'RUB', name: 'Российский рубль' },
  { code: 'TRY', name: 'Турецкая лира' },
  { code: 'GBP', name: 'Фунт стерлингов' },
];

// Демо-курсы: сколько AZN стоит 1 единица валюты.
const AZN_PER_UNIT: Record<Currency, number> = {
  AZN: 1,
  USD: 1.7,
  EUR: 1.85,
  RUB: 0.0185,
  TRY: 0.05,
  GBP: 2.15,
};

// Прямые котировки банка-партнёра (имеют приоритет над кросс-курсом).
const DIRECT_QUOTES: Partial<Record<string, number>> = {
  'EUR/TRY': AZN_PER_UNIT.TRY / AZN_PER_UNIT.EUR,
};

const DECIMALS: Partial<Record<Currency, number>> = {
  RUB: 0,
};

const HISTORY_KEY = 'fu_sandbox_fx_history';
const AMOUNT_KEY = 'fu_sandbox_fx_amount';
const MAX_HISTORY = 5;

type Conversion = {
  id: number;
  amount: number;
  from: Currency;
  to: Currency;
  rate: number;
  result: number;
  date: string;
};

function getRate(from: Currency, to: Currency): number {
  const direct = DIRECT_QUOTES[`${from}/${to}`];
  if (direct !== undefined) return direct;
  return AZN_PER_UNIT[from] / AZN_PER_UNIT[to];
}

function formatMoney(value: number | null, currency: Currency): string {
  return (value ?? NaN).toFixed(DECIMALS[currency] ?? 2);
}

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* storage unavailable — ignore */
  }
}

export function CurrencyConverter() {
  const [amount, setAmount] = useState('');
  const [from, setFrom] = useState<Currency>('USD');
  const [to, setTo] = useState<Currency>('AZN');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Conversion | null>(null);
  const [history, setHistory] = useState<Conversion[]>([]);

  useEffect(() => {
    document.documentElement.lang = 'ru';
    const savedAmount = readStorage(AMOUNT_KEY);
    if (savedAmount !== null) setAmount(savedAmount);
    const savedHistory = readStorage(HISTORY_KEY);
    if (savedHistory) {
      try {
        const parsed = JSON.parse(savedHistory);
        if (Array.isArray(parsed)) setHistory(parsed as Conversion[]);
      } catch {
        /* corrupted history — start fresh */
      }
    }
  }, []);

  function handleAmountChange(value: string) {
    setAmount(value);
    setError(null);
    writeStorage(AMOUNT_KEY, value);
  }

  function handleConvert() {
    if (amount.trim() === '') {
      setError('Введите сумму');
      setResult(null);
      return;
    }
    if (from === to) {
      setError('Выберите разные валюты');
      setResult(null);
      return;
    }

    const value = parseFloat(amount);
    const rate = getRate(from, to);
    const conversion: Conversion = {
      id: Date.now(),
      amount: value,
      from,
      to,
      rate,
      result: value * rate,
      date: new Date().toISOString(),
    };

    setError(null);
    setResult(conversion);
    const nextHistory = [...history, conversion].slice(-MAX_HISTORY);
    setHistory(nextHistory);
    writeStorage(HISTORY_KEY, JSON.stringify(nextHistory));
  }

  function handleSwap() {
    setFrom(to);
    setTo(from);
  }

  function handleClearHistory() {
    setHistory([]);
  }

  return (
    <main className="min-h-screen bg-slate-100 px-4 py-8 text-slate-900">
      <div className="mx-auto max-w-xl">
        <header className="mb-6">
          <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600">
            FutureUp QA · учебный стенд
          </p>
          <h1 className="mt-1 text-2xl font-bold">Конвертер валют — учебный стенд FutureUp</h1>
          <p className="mt-2 text-sm text-slate-600">
            Курсы демонстрационные и не меняются. Стенд предназначен для практики тестирования.
          </p>
        </header>

        <section className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <div className="mb-1 text-sm font-medium text-slate-700">Сумма</div>
          <input
            id="fx-amount"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            maxLength={25}
            value={amount}
            onChange={(e) => handleAmountChange(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-lg outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200"
          />

          <div className="mt-4 flex items-end gap-2">
            <div className="min-w-[120px] flex-1">
              <label htmlFor="fx-from" className="mb-1 block text-sm font-medium text-slate-700">
                Из валюты
              </label>
              <select
                id="fx-from"
                value={from}
                onChange={(e) => setFrom(e.target.value as Currency)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2"
              >
                {CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code} title={c.name}>
                    {c.code}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={handleSwap}
              aria-label="Поменять валюты местами"
              title="Поменять валюты местами"
              className="flex h-[42px] w-9 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-slate-50 text-lg hover:bg-slate-200"
            >
              ⇄
            </button>

            <div className="min-w-[120px] flex-1">
              <label htmlFor="fx-to" className="mb-1 block text-sm font-medium text-slate-700">
                В валюту
              </label>
              <select
                id="fx-to"
                value={to}
                onChange={(e) => setTo(e.target.value as Currency)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2"
              >
                {CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code} title={c.name}>
                    {c.code}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <button
            type="button"
            onClick={handleConvert}
            className="mt-5 w-full rounded-lg bg-indigo-600 px-4 py-2.5 font-semibold text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-300"
          >
            Конвертирвать
          </button>

          {error && (
            <p role="alert" className="mt-3 text-sm font-medium text-red-600">
              {error}
            </p>
          )}

          {result && (
            <div className="mt-5 rounded-xl bg-indigo-50 p-4" data-testid="fx-result">
              <p className="text-2xl font-bold">
                {formatMoney(result.amount, result.from)} {result.from} ={' '}
                {formatMoney(result.result, result.to)} {result.to}
              </p>
              <p className="mt-1 text-sm text-slate-600">
                Курс: 1 {result.from} = {result.rate.toFixed(4)} {result.to}
              </p>
              <p className="text-sm text-slate-600">
                Дата: {new Date(result.date).toLocaleDateString('ru-RU')}
              </p>
            </div>
          )}
        </section>

        <section className="mt-6 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-lg font-semibold">История (последние {MAX_HISTORY})</h2>
            <button
              type="button"
              onClick={handleClearHistory}
              disabled={history.length === 0}
              className="rounded-lg border border-slate-300 px-3 py-1 text-sm hover:bg-slate-100 disabled:opacity-50"
            >
              Очистить
            </button>
          </div>
          {history.length === 0 ? (
            <p className="text-sm text-slate-500">История пуста</p>
          ) : (
            <ul className="divide-y divide-slate-100" data-testid="fx-history">
              {history.map((h) => (
                <li key={h.id} className="flex justify-between gap-3 py-2 text-sm">
                  <span>
                    {formatMoney(h.amount, h.from)} {h.from} → {formatMoney(h.result, h.to)} {h.to}
                  </span>
                  <span className="shrink-0 text-slate-500">
                    {new Date(h.date).toLocaleDateString('en-US')}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}
