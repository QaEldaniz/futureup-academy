'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { getLocalized } from '@/lib/admin-locale';
import { getAdminT } from '@/lib/admin-translations';
import { cn } from '@/lib/utils';
import { Check, Loader2, Pencil, X } from 'lucide-react';
import { azn, dateLabel, monthLabel, type EnrollmentPaymentsView, type MonthState } from './shared';

const METHODS = ['cash', 'card', 'transfer', 'other'] as const;
const todayBaku = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Baku' }).format(new Date());

/**
 * One enrollment: course / group, monthly fee and the month chips (green = paid, red = debt, grey = not due).
 * ADMIN / SUPER_ADMIN (`canWrite`) edit the fee and mark months paid / unpaid; the CEO only reads.
 */
export function EnrollmentPayments({
  studentId, enrollment: e, canWrite, onChanged, showCourse = true,
}: {
  studentId: string;
  enrollment: EnrollmentPaymentsView;
  canWrite: boolean;
  onChanged: () => void | Promise<void>;
  showCourse?: boolean;
}) {
  const { token, adminLocale } = useAuthStore();
  const t = getAdminT('ceo', adminLocale);
  const [open, setOpen] = useState<MonthState | null>(null);
  const [feeEdit, setFeeEdit] = useState<string | null>(null);
  const [form, setForm] = useState({ amount: '', paidAt: '', method: 'cash', note: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const opts = { token: token || undefined };
  const base = `/admin/ceo`;
  const methodLabel = (m: string | null) =>
    m === 'cash' ? t.methodCash : m === 'card' ? t.methodCard : m === 'transfer' ? t.methodTransfer : m === 'other' ? t.methodOther : '—';

  const openMonth = (m: MonthState) => {
    setError('');
    if (open?.month === m.month) { setOpen(null); return; }
    setOpen(m);
    setForm({
      amount: String(m.amount ?? e.monthlyFee ?? ''),
      paidAt: m.paidAt ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Baku' }).format(new Date(m.paidAt)) : todayBaku(),
      method: m.method || 'cash',
      note: m.note || '',
    });
  };

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      setOpen(null);
      setFeeEdit(null);
      await onChanged();
    } catch (err) {
      setError((err as Error).message || t.error);
    } finally {
      setBusy(false);
    }
  };

  const savePayment = () => open && run(() => api.put(`${base}/payments/${studentId}/${e.courseId}/${open.month}`, {
    amount: form.amount === '' ? null : Number(form.amount.replace(',', '.')),
    paidAt: form.paidAt ? `${form.paidAt}T12:00:00+04:00` : null,
    method: form.method,
    note: form.note,
  }, opts));

  const removePayment = () => {
    if (!open || !window.confirm(`${t.confirmUnpaid} (${monthLabel(open.month, adminLocale)})`)) return;
    run(() => api.delete(`${base}/payments/${studentId}/${e.courseId}/${open.month}`, opts));
  };

  const saveFee = () => feeEdit !== null && run(() => api.put(`${base}/enrollments/${studentId}/${e.courseId}/fee`, {
    monthlyFee: feeEdit.trim() === '' ? null : Number(feeEdit.replace(',', '.')),
  }, opts));

  const inputCls = 'w-full text-sm px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white';

  return (
    <div className="py-3 space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {showCourse && (
          <span className="text-sm font-medium text-gray-900 dark:text-white">{getLocalized(e.course, 'title', adminLocale)}</span>
        )}
        <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300">
          {t.group}: {e.group?.name || t.noGroup}
        </span>
        {e.status !== 'ACTIVE' && (
          <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400">
            {e.status === 'COMPLETED' ? t.statusCompleted : t.statusDropped}
          </span>
        )}
        <span className="text-xs text-gray-500 dark:text-gray-400">
          {t.monthlyFee}:{' '}
          {feeEdit === null ? (
            <>
              <b className="text-gray-900 dark:text-white">{azn(e.monthlyFee)}</b>
              {e.feeSource === 'course' && <span className="text-gray-500 dark:text-gray-400"> ({t.feeFromCourse})</span>}
              {e.feeSource === 'none' && <span className="text-amber-700 dark:text-amber-500"> ({t.feeNotSet})</span>}
              {canWrite && (
                <button
                  type="button"
                  onClick={() => setFeeEdit(e.feeSource === 'enrollment' && e.monthlyFee !== null ? String(e.monthlyFee) : '')}
                  className="ml-1 inline-flex align-middle p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500 dark:text-gray-400 hover:text-primary-500"
                  aria-label={t.edit}
                  title={t.edit}
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              )}
            </>
          ) : (
            <span className="inline-flex items-center gap-1 align-middle">
              <input
                type="number" min="0" step="0.01" inputMode="decimal" value={feeEdit}
                onChange={(ev) => setFeeEdit(ev.target.value)}
                placeholder={e.feeSource !== 'enrollment' && e.monthlyFee !== null ? String(e.monthlyFee) : '0'}
                title={t.feeHint}
                className="w-24 text-sm px-2 py-1 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white"
              />
              <span>₼</span>
              <button type="button" disabled={busy} onClick={saveFee} className="p-1 rounded text-emerald-700 dark:text-emerald-500 hover:bg-emerald-500/10" aria-label={t.save}><Check className="w-4 h-4" /></button>
              <button type="button" onClick={() => setFeeEdit(null)} className="p-1 rounded text-gray-500 dark:text-gray-400 hover:bg-gray-500/10" aria-label={t.cancel}><X className="w-4 h-4" /></button>
            </span>
          )}
        </span>
        <span className={cn('text-xs font-semibold ml-auto', e.debtMonths.length ? 'text-red-600 dark:text-red-500' : 'text-emerald-700 dark:text-emerald-500')}>
          {e.debtMonths.length ? `${t.debt}: ${azn(e.debtAmount)} · ${e.debtMonths.length} ${t.months}` : t.noDebt}
        </span>
      </div>

      {e.startUnknown && <p className="text-[11px] text-amber-700 dark:text-amber-500">{t.startUnknown}</p>}

      <div className="flex flex-wrap gap-1.5">
        {e.months.map((m) => {
          const debt = m.due && !m.paid;
          const title = `${monthLabel(m.month, adminLocale)} — ${m.paid ? `${t.paid} ${azn(m.amount)}` : m.due ? t.unpaid : t.notDue}`;
          const clickable = canWrite || m.paid;
          return (
            <button
              key={m.month}
              type="button"
              title={title}
              aria-label={title}
              disabled={!clickable}
              onClick={() => openMonth(m)}
              className={cn(
                'px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors',
                m.paid && 'bg-emerald-500/15 border-emerald-500/30 text-emerald-700 dark:text-emerald-400',
                debt && 'bg-red-500/15 border-red-500/40 text-red-700 dark:text-red-400',
                !m.paid && !m.due && 'bg-gray-100 dark:bg-gray-800/60 border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400',
                clickable ? 'cursor-pointer hover:brightness-110' : 'cursor-default',
                open?.month === m.month && 'ring-2 ring-primary-500/60',
              )}
            >
              {m.paid ? '✓ ' : debt ? '! ' : ''}{monthLabel(m.month, adminLocale)}
            </button>
          );
        })}
      </div>

      {error && <p className="text-xs text-red-600 dark:text-red-500">{error}</p>}

      {open && !canWrite && open.paid && (
        <div className="text-xs text-gray-600 dark:text-gray-300 bg-gray-50 dark:bg-gray-900/60 border border-gray-200 dark:border-gray-800 rounded-xl p-3 space-y-0.5">
          <p><b>{monthLabel(open.month, adminLocale)}</b> — {t.paid} {azn(open.amount)}</p>
          <p>{t.paidAt}: {dateLabel(open.paidAt, adminLocale)} · {t.method}: {methodLabel(open.method)}</p>
          {open.note && <p>{t.note}: {open.note}</p>}
        </div>
      )}

      {open && canWrite && (
        <div className="bg-gray-50 dark:bg-gray-900/60 border border-gray-200 dark:border-gray-800 rounded-xl p-3 space-y-3">
          <p className="text-sm font-semibold text-gray-900 dark:text-white">
            {monthLabel(open.month, adminLocale)} — {open.paid ? t.paid : t.unpaid}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <label className="text-xs text-gray-500 dark:text-gray-400 space-y-1">
              <span>{t.amount}, ₼</span>
              <input type="number" min="0" step="0.01" inputMode="decimal" value={form.amount} onChange={(ev) => setForm({ ...form, amount: ev.target.value })} className={inputCls} />
            </label>
            <label className="text-xs text-gray-500 dark:text-gray-400 space-y-1">
              <span>{t.paidAt}</span>
              <input type="date" value={form.paidAt} onChange={(ev) => setForm({ ...form, paidAt: ev.target.value })} className={inputCls} />
            </label>
            <label className="text-xs text-gray-500 dark:text-gray-400 space-y-1">
              <span>{t.method}</span>
              <select value={form.method} onChange={(ev) => setForm({ ...form, method: ev.target.value })} className={inputCls}>
                {METHODS.map((m) => <option key={m} value={m}>{methodLabel(m)}</option>)}
              </select>
            </label>
            <label className="text-xs text-gray-500 dark:text-gray-400 space-y-1">
              <span>{t.note}</span>
              <input type="text" maxLength={500} value={form.note} onChange={(ev) => setForm({ ...form, note: ev.target.value })} className={inputCls} />
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={savePayment} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} {open.paid ? t.save : t.markPaid}
            </button>
            {open.paid && (
              <button type="button" disabled={busy} onClick={removePayment} className="px-3 py-2 rounded-xl text-sm font-medium border border-red-500/40 text-red-600 dark:text-red-500 hover:bg-red-500/10 disabled:opacity-50">
                {t.markUnpaid}
              </button>
            )}
            <button type="button" onClick={() => setOpen(null)} className="px-3 py-2 rounded-xl text-sm text-gray-500 dark:text-gray-400 hover:bg-gray-500/10">{t.cancel}</button>
          </div>
        </div>
      )}
    </div>
  );
}
