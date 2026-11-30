'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Clock, ExternalLink, Loader2, UserX } from 'lucide-react';
import { cn } from '@/lib/utils';
import { type DeleteRequestView, type MobileT, MobileApiError, btnGhost, btnPrimary, card, dateTime, errorText, input, mobileApi } from './shared';

type Filter = 'PENDING' | 'PROCESSED' | 'ALL';
const MAX_NOTE = 1000;

interface ListResponse { data: DeleteRequestView[]; counts: { PENDING: number; PROCESSED: number } }

function RequestCard({ t, locale, r, onProcessed }: { t: MobileT; locale: string; r: DeleteRequestView; onProcessed: () => void }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    if (!note.trim()) { setError(t.noteRequired); return; }
    setBusy(true);
    setError('');
    try {
      await mobileApi(`/admin/mobile/delete-requests/${encodeURIComponent(r.id)}/process`, { method: 'POST', json: { note: note.trim() } });
      setOpen(false);
      onProcessed();
    } catch (e) {
      setError(errorText(e, t, { ALREADY_PROCESSED: t.errAlreadyProcessed, INVALID_NOTE: t.noteRequired }));
      if (e instanceof MobileApiError && e.code === 'ALREADY_PROCESSED') onProcessed(); // another admin was first
    } finally {
      setBusy(false);
    }
  };

  const pending = r.status === 'PENDING';
  const account = !r.student.exists ? t.accountDeleted : r.student.isActive ? t.accountActive : t.accountDeactivated;

  return (
    <li className={cn(card, 'p-4', pending && 'border-amber-500/30')} data-testid="delete-request">
      <div className="flex flex-col md:flex-row md:items-start gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-gray-900 dark:text-white">{r.student.name}</span>
            <span className={cn(
              'inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full',
              pending ? 'bg-amber-500/15 text-amber-700 dark:text-amber-500' : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-500',
            )}>
              {pending ? <Clock className="w-3 h-3" /> : <CheckCircle2 className="w-3 h-3" />}
              {pending ? t.statusPending : t.statusProcessed}
            </span>
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{r.student.email}</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 mt-2 text-xs">
            <dt className="text-gray-500 dark:text-gray-400">{t.requestedAt}</dt>
            <dd className="text-gray-800 dark:text-gray-200">{dateTime(r.requestedAt, locale)}</dd>
            <dt className="text-gray-500 dark:text-gray-400">{t.reason}</dt>
            <dd className={cn('whitespace-pre-wrap break-words', r.reason ? 'text-gray-800 dark:text-gray-200' : 'text-gray-500 dark:text-gray-400 italic')}>{r.reason || t.noReason}</dd>
            <dt className="text-gray-500 dark:text-gray-400">{t.account}</dt>
            <dd className={cn(!r.student.exists ? 'text-gray-500 dark:text-gray-400' : r.student.isActive ? 'text-emerald-700 dark:text-emerald-500' : 'text-red-600 dark:text-red-500')}>
              {account}
              {r.student.exists && (
                <Link href={`/admin/students/${r.student.id}/edit`} className="ml-2 text-primary-600 dark:text-primary-300 hover:underline inline-flex items-center gap-1">
                  {t.openStudent} <ExternalLink className="w-3 h-3" />
                </Link>
              )}
            </dd>
            {!pending && (
              <>
                <dt className="text-gray-500 dark:text-gray-400">{t.processedBy}</dt>
                <dd className="text-gray-800 dark:text-gray-200">
                  {r.processedBy ? `${r.processedBy.name} (${r.processedBy.email})` : '—'} · {dateTime(r.processedAt, locale)}
                </dd>
                <dt className="text-gray-500 dark:text-gray-400">{t.note}</dt>
                <dd className="text-gray-800 dark:text-gray-200 whitespace-pre-wrap break-words">{r.note}</dd>
              </>
            )}
          </dl>
        </div>
        {pending && !open && (
          <button type="button" onClick={() => setOpen(true)} className={cn(btnGhost, 'self-start border border-gray-200 dark:border-gray-700/60')}>
            <CheckCircle2 className="w-4 h-4" /> {t.markProcessed}
          </button>
        )}
      </div>
      {pending && open && (
        <div className="mt-3 space-y-2">
          <textarea
            value={note}
            onChange={(e) => { setNote(e.target.value); setError(''); }}
            maxLength={MAX_NOTE}
            rows={2}
            autoFocus
            placeholder={t.notePlaceholder}
            aria-label={t.notePlaceholder}
            className={cn(input, 'resize-y')}
          />
          {error && <p role="alert" className="text-xs text-red-600 dark:text-red-500">{error}</p>}
          <div className="flex gap-2 justify-end">
            <button type="button" onClick={() => { setOpen(false); setError(''); }} className={btnGhost}>{t.cancel}</button>
            <button type="button" onClick={submit} disabled={busy || !note.trim()} className={btnPrimary}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />} {t.confirm}
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

export function DeleteRequestsPanel({ t, locale, onCounts }: { t: MobileT; locale: string; onCounts: (pending: number) => void }) {
  const [filter, setFilter] = useState<Filter>('PENDING');
  const [list, setList] = useState<ListResponse | null>(null);
  const [error, setError] = useState('');

  const seq = useRef(0);
  // A card's "processed" callback may arrive after the filter changed: always reload the current filter
  const filterRef = useRef(filter);
  useEffect(() => { filterRef.current = filter; }, [filter]);

  const load = useCallback(async () => {
    const my = ++seq.current;
    const f = filterRef.current;
    setError('');
    try {
      const r = await mobileApi<ListResponse>(`/admin/mobile/delete-requests${f === 'ALL' ? '' : `?status=${f}`}`);
      if (my !== seq.current) return; // a newer load was started meanwhile
      setList(r);
      onCounts(r.counts.PENDING);
    } catch (e) {
      if (my === seq.current) setError(errorText(e, t));
    }
  }, [t, onCounts]);

  useEffect(() => { load(); }, [filter, load]);

  const filters: Array<[Filter, string, number | null]> = [
    ['PENDING', t.filterPending, list?.counts.PENDING ?? null],
    ['PROCESSED', t.filterProcessed, list?.counts.PROCESSED ?? null],
    ['ALL', t.filterAll, list ? list.counts.PENDING + list.counts.PROCESSED : null],
  ];

  return (
    <div className="space-y-4">
      <div className={card}>
        <h2 className="font-semibold text-gray-900 dark:text-white flex items-center gap-2"><UserX className="w-4 h-4 text-primary-500" /> {t.delTitle}</h2>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{t.delHint}</p>
        <div className="flex flex-wrap gap-2 mt-4" role="tablist" aria-label={t.delTitle}>
          {filters.map(([f, label, n]) => (
            <button
              key={f}
              type="button"
              role="tab"
              aria-selected={filter === f}
              onClick={() => setFilter(f)}
              className={cn(
                'px-3 py-1.5 rounded-xl text-sm font-medium transition-colors',
                filter === f ? 'bg-primary-500/15 text-primary-600 dark:text-primary-300' : 'text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800/50',
              )}
            >
              {label}{n !== null && <span className="ml-1.5 text-xs opacity-70">{n}</span>}
            </button>
          ))}
        </div>
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-500">{error}</p>}
      {!list && !error && <Loader2 className="w-6 h-6 animate-spin text-primary-500" />}
      {list && list.data.length === 0 && <p className="text-sm text-gray-500 dark:text-gray-400 text-center py-8">{t.noRequests}</p>}
      {list && list.data.length > 0 && (
        <ul className="space-y-3">
          {list.data.map((r) => <RequestCard key={r.id} t={t} locale={locale} r={r} onProcessed={load} />)}
        </ul>
      )}
    </div>
  );
}
