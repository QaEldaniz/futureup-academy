'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { api, type LogEntry } from '@/lib/api';
import { useLab } from '@/lib/lab-context';
import { bakuDateTime } from '@/lib/format';
import { ErrorNote } from '@/components/ErrorNote';

/** M15 «Логи» (LOG-3): search by request-id, only the own sandbox. */
function LogsInner() {
  const { t } = useLab();
  const params = useSearchParams();
  const [rid, setRid] = useState(params.get('requestId') ?? '');
  const [rows, setRows] = useState<LogEntry[] | null>(null);
  const [error, setError] = useState<unknown>(null);

  return (
    <div className="space-y-4" data-testid="logs-page">
      <h1 className="text-2xl font-bold">{t('logs.title')}</h1>
      <form
        className="flex max-w-xl gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          setRows(null);
          try {
            setRows(await api<LogEntry[]>(`/logs?requestId=${encodeURIComponent(rid.trim())}`));
          } catch (err) {
            setError(err);
          }
        }}
      >
        <input className="input font-mono" placeholder="req_3f9a1c2b7d4e5f60" aria-label={t('logs.requestId')} value={rid} onChange={(e) => setRid(e.target.value)} data-testid="logs-request-id" />
        <button type="submit" className="btn-primary" data-testid="logs-find">
          {t('logs.find')}
        </button>
      </form>
      {!rows && !error ? <p className="text-sm text-gray-500">{t('logs.empty')}</p> : null}
      <ErrorNote error={error} testId="logs-error" />
      {rows?.map((r) => (
        <dl key={r.requestId} className="card grid grid-cols-[140px_1fr] gap-x-3 gap-y-1 p-4 text-sm" data-testid="log-entry" data-level={r.level}>
          <dt className="text-gray-500">{t('logs.time')}</dt>
          <dd>{bakuDateTime(r.createdAt)}</dd>
          <dt className="text-gray-500">{t('logs.level')}</dt>
          <dd data-testid="log-level" className={r.level === 'ERROR' ? 'font-bold text-red-600' : r.level === 'WARN' ? 'font-bold text-amber-700' : ''}>
            {r.level}
          </dd>
          <dt className="text-gray-500">Request</dt>
          <dd className="font-mono">
            {r.method} {r.path} → {r.status}
          </dd>
          <dt className="text-gray-500">{t('logs.duration')}</dt>
          <dd>{r.ms} ms</dd>
          <dt className="text-gray-500">{t('logs.user')}</dt>
          <dd className="font-mono text-xs">{r.userId ?? '—'}</dd>
          <dt className="text-gray-500">{t('logs.message')}</dt>
          <dd className="font-mono text-xs whitespace-pre-wrap" data-testid="log-message">
            {r.message ?? r.errorCode ?? '—'}
          </dd>
          <dt className="text-gray-500">{t('logs.body')}</dt>
          <dd className="font-mono text-xs break-all" data-testid="log-body">
            {r.body ?? '—'}
          </dd>
        </dl>
      ))}
    </div>
  );
}

export default function LogsPage() {
  return (
    <Suspense>
      <LogsInner />
    </Suspense>
  );
}
