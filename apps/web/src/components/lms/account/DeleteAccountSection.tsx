'use client';

import { useState } from 'react';
import { AlertTriangle, Loader2, Trash2 } from 'lucide-react';
import { authFetch } from '@/lib/auth-fetch';
import { useAuthStore } from '@/stores/auth';
import { useLmsT } from '@/hooks/useLmsT';
import { useViewAsReadOnly } from '@/hooks/useViewAs';
import { Dialog } from '@/components/lms/habit/Dialog';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
const MAX_REASON = 1000;
/** sessionStorage marker read by /[locale]/account-deleted: it then clears the local session. */
export const ACCOUNT_DELETED_FLAG = 'fu_account_deleted';

const WILL = ['delWill1', 'delWill2', 'delWill3', 'delWill4'];

/**
 * "Delete account" (Apple 5.1.1(v), plan M1-03): POST /api/student/account/delete-request.
 * The API deactivates the account, revokes the sessions and clears the cookies; the browser
 * then leaves the LMS for the confirmation page, which finishes the local logout.
 * Not available in a read-only "view as student" tab.
 */
export function DeleteAccountSection() {
  const { t, locale } = useLmsT();
  const email = useAuthStore((s) => s.user?.email || '');
  const readOnly = useViewAsReadOnly();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const matches = !!email && typed.trim().toLowerCase() === email.toLowerCase();

  const close = () => {
    if (busy) return;
    setOpen(false);
    setTyped('');
    setReason('');
    setError(false);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!matches || busy || readOnly) return;
    setBusy(true);
    setError(false);
    try {
      const res = await authFetch(`${API_URL}/api/student/account/delete-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reason.trim() ? { reason: reason.trim().slice(0, MAX_REASON) } : {}),
      });
      if (res.status !== 202 && !res.ok) throw new Error(`HTTP ${res.status}`);
      try { sessionStorage.setItem(ACCOUNT_DELETED_FLAG, '1'); } catch { /* the page still works without it */ }
      // Hard navigation out of the LMS (its guard would send a logged-out user to /login)
      window.location.replace(locale === 'az' ? '/account-deleted' : `/${locale}/account-deleted`);
    } catch {
      setError(true);
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="delete-account-title" className="rounded-2xl border border-red-200 dark:border-red-900/50 bg-white dark:bg-gray-900 p-4 sm:p-6" data-testid="delete-account">
      <h2 id="delete-account-title" className="flex items-center gap-2 text-lg font-bold text-gray-900 dark:text-white">
        <Trash2 className="w-5 h-5 text-red-600 dark:text-red-500" aria-hidden="true" />
        {t('delTitle')}
      </h2>
      <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">{t('delIntro')}</p>
      <ul className="mt-3 space-y-1.5 text-sm text-gray-600 dark:text-gray-400 list-disc pl-5">
        {WILL.map((k) => <li key={k}>{t(k)}</li>)}
      </ul>
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={readOnly}
        title={readOnly ? t('vaDisabledHint') : undefined}
        className="mt-4 inline-flex items-center gap-2 rounded-xl border border-red-300 dark:border-red-800 px-4 py-2.5 text-sm font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent"
      >
        <Trash2 className="w-4 h-4" aria-hidden="true" />
        {t('delButton')}
      </button>
      {readOnly && <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">{t('vaDisabledHint')}</p>}

      {open && !readOnly && (
        <Dialog title={t('delDialogTitle')} onClose={close}>
          <form onSubmit={submit} className="space-y-4" data-testid="delete-account-form">
            <div className="flex gap-3 rounded-xl bg-red-50 dark:bg-red-900/20 p-3 text-sm text-red-700 dark:text-red-300">
              <AlertTriangle className="w-5 h-5 shrink-0" aria-hidden="true" />
              <ul className="space-y-1">
                {WILL.slice(0, 3).map((k) => <li key={k}>{t(k)}</li>)}
              </ul>
            </div>
            <div>
              <label htmlFor="del-email" className="block text-sm font-medium text-gray-900 dark:text-white break-words">
                {t('delConfirmLabel', { email })}
              </label>
              <input
                id="del-email"
                type="email"
                autoComplete="off"
                inputMode="email"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                aria-invalid={typed.length > 0 && !matches}
                className="mt-2 w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-3 py-2.5 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-red-400"
              />
              {typed.length > 0 && !matches && typed.includes('@') && (
                <p className="mt-1 text-xs text-red-600 dark:text-red-400">{t('delMismatch')}</p>
              )}
            </div>
            <div>
              <label htmlFor="del-reason" className="block text-sm font-medium text-gray-900 dark:text-white">{t('delReasonLabel')}</label>
              <textarea
                id="del-reason"
                rows={3}
                maxLength={MAX_REASON}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="mt-2 w-full resize-y rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-3 py-2.5 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-400"
              />
              <p className="mt-1 text-right text-xs text-gray-500 dark:text-gray-400">{reason.length}/{MAX_REASON}</p>
            </div>
            {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{t('delError')}</p>}
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
              <button type="button" onClick={close} disabled={busy} className="rounded-xl px-4 py-2.5 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-50">
                {t('cancel')}
              </button>
              <button
                type="submit"
                disabled={!matches || busy}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Trash2 className="w-4 h-4" aria-hidden="true" />}
                {busy ? t('delSubmitting') : t('delSubmit')}
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </section>
  );
}
