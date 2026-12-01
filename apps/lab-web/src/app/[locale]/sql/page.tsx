'use client';

import { useEffect, useState } from 'react';
import { api, type SqlResult, type SqlSchema } from '@/lib/api';
import { useLab } from '@/lib/lab-context';
import { ErrorNote } from '@/components/ErrorNote';

/** Starting points for lessons 2.12–2.15 (the bug key uses the same table and column names). */
const EXAMPLES = [
  'SELECT number, status, subtotal, discount, delivery_fee, total FROM orders ORDER BY created_at DESC LIMIT 10',
  "SELECT o.number, h.from_status, h.to_status, h.actor_role, h.created_at\nFROM order_status_history h JOIN orders o ON o.id = h.order_id\nORDER BY h.created_at DESC LIMIT 20",
  "SELECT sku, name_ru, price, old_price, stock, reserved FROM products WHERE sku LIKE 'FM-10%' ORDER BY sku",
  'SELECT lower(email) AS email, count(*) FROM users GROUP BY lower(email) HAVING count(*) > 1',
  'SELECT code, type, value, min_order, usage_limit, used_count, valid_from, valid_to FROM promo_codes',
];

/** «SQL» page: read-only SELECTs over the data of the current sandbox (POST /api/lab/sql). */
export default function SqlPage() {
  const { t } = useLab();
  const [schema, setSchema] = useState<SqlSchema | null>(null);
  const [query, setQuery] = useState(EXAMPLES[0]);
  const [result, setResult] = useState<SqlResult | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<SqlSchema>('/sql/schema')
      .then(setSchema)
      .catch((e) => setError(e));
  }, []);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await api<SqlResult>('/sql', { method: 'POST', body: { query } }));
    } catch (e) {
      setResult(null);
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  if (schema && !schema.enabled) {
    return (
      <div className="space-y-3" data-testid="sql-page">
        <h1 className="text-2xl font-bold">{t('sql.title')}</h1>
        <p className="text-sm text-gray-600" data-testid="sql-disabled">
          {t('sql.disabled')}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="sql-page">
      <div>
        <h1 className="text-2xl font-bold">{t('sql.title')}</h1>
        <p className="text-sm text-gray-600">{t('sql.intro', { rows: schema?.rowLimit ?? 500, sec: (schema?.timeoutMs ?? 3000) / 1000 })}</p>
        <p className="text-xs text-gray-500">{t('sql.rules')}</p>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_280px]">
        <div className="min-w-0 space-y-3">
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              void run();
            }}
          >
            <textarea
              className="input min-h-36 font-mono text-sm"
              spellCheck={false}
              value={query}
              maxLength={5000}
              placeholder={t('sql.placeholder')}
              aria-label={t('sql.title')}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  void run();
                }
              }}
              data-testid="sql-query"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button type="submit" className="btn-primary" disabled={busy || !query.trim()} data-testid="sql-run">
                {busy ? t('sql.running') : t('sql.run')}
              </button>
              <span className="text-xs text-gray-500">Ctrl/⌘ + Enter</span>
            </div>
          </form>

          <details className="text-sm">
            <summary className="cursor-pointer font-semibold text-gray-700">{t('sql.examples')}</summary>
            <ul className="mt-2 space-y-1">
              {EXAMPLES.map((ex) => (
                <li key={ex}>
                  <button type="button" className="w-full rounded-lg bg-gray-50 px-2 py-1 text-left font-mono text-xs break-all whitespace-pre-wrap hover:bg-brand-50" onClick={() => setQuery(ex)}>
                    {ex}
                  </button>
                </li>
              ))}
            </ul>
          </details>

          <ErrorNote error={error} testId="sql-error" />

          {result ? (
            <div className="space-y-2" data-testid="sql-result">
              <p className="text-xs text-gray-500" data-testid="sql-row-count">
                {t('sql.rows', { n: result.rowCount, ms: result.ms })}
              </p>
              {result.truncated ? (
                <p className="text-xs font-semibold text-amber-700" data-testid="sql-truncated">
                  {t('sql.truncated', { n: result.rowCount })}
                </p>
              ) : null}
              <div className="card max-h-[60vh] overflow-auto">
                <table className="min-w-full text-left text-xs">
                  <thead className="sticky top-0 bg-gray-50">
                    <tr>
                      {result.columns.map((c, i) => (
                        <th key={`${c.name}-${i}`} className="border-b border-gray-200 px-2 py-1.5 font-mono font-semibold whitespace-nowrap" title={c.type}>
                          {c.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.length === 0 ? (
                      <tr>
                        <td className="px-2 py-2 text-gray-500" colSpan={Math.max(result.columns.length, 1)}>
                          {t('sql.noRows')}
                        </td>
                      </tr>
                    ) : (
                      result.rows.map((row, ri) => (
                        <tr key={ri} className="odd:bg-white even:bg-gray-50/60" data-testid="sql-row">
                          {row.map((v, ci) => (
                            <td key={ci} className="border-b border-gray-100 px-2 py-1 font-mono whitespace-nowrap">
                              {v === null ? <span className="text-gray-400">NULL</span> : typeof v === 'object' ? JSON.stringify(v) : String(v)}
                            </td>
                          ))}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </div>

        <aside className="space-y-2 text-xs" data-testid="sql-schema">
          <h2 className="text-sm font-semibold">{t('sql.schema')}</h2>
          {schema?.tables.map((tb) => (
            <details key={tb.table} className="card px-3 py-2">
              <summary className="cursor-pointer">
                <span className="font-mono font-semibold">{tb.table}</span>
                {tb.note ? <span className="block text-[11px] text-gray-500">{tb.note}</span> : null}
              </summary>
              <ul className="mt-1 space-y-0.5 font-mono">
                {tb.columns.map((c) => (
                  <li key={c.name} className="flex justify-between gap-2">
                    <button type="button" className="text-left hover:text-brand-600" onClick={() => setQuery((q) => `${q}${/\s$/.test(q) || !q ? '' : ' '}${c.name}`)}>
                      {c.name}
                    </button>
                    <span className="text-gray-400">{c.type}</span>
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </aside>
      </div>
    </div>
  );
}
