'use client';

import { useEffect } from 'react';
import { useLocale } from 'next-intl';
import { CheckCircle2, Home } from 'lucide-react';
import { Link } from '@/i18n/routing';
import translations, { type LmsLocale } from '@/lib/lms-translations';
import { useAuthStore } from '@/stores/auth';
import { ACCOUNT_DELETED_FLAG } from '@/components/lms/account/DeleteAccountSection';

/**
 * Confirmation after "Delete account" in the student profile. Arriving from that flow (session
 * flag), it finishes the local logout: the API has already deactivated the account and cleared
 * the cookies, here the persisted auth store is reset.
 */
export default function AccountDeletedPage() {
  const locale = useLocale() as LmsLocale;
  const t = (key: string) => translations[key]?.[locale] || translations[key]?.en || key;

  useEffect(() => {
    try {
      if (sessionStorage.getItem(ACCOUNT_DELETED_FLAG)) {
        sessionStorage.removeItem(ACCOUNT_DELETED_FLAG);
        useAuthStore.getState().logout();
      }
    } catch { /* storage blocked: the LMS guard logs out on the next visit (401) */ }
  }, []);

  return (
    <section className="min-h-[70vh] flex items-center justify-center px-4 pt-28 pb-16">
      <div className="w-full max-w-lg rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-6 sm:p-8 text-center shadow-sm" data-testid="account-deleted">
        <div className="mx-auto mb-4 w-14 h-14 rounded-2xl bg-green-50 dark:bg-green-900/20 flex items-center justify-center">
          <CheckCircle2 className="w-7 h-7 text-green-600 dark:text-green-400" aria-hidden="true" />
        </div>
        <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white">{t('delDoneTitle')}</h1>
        <p className="mt-3 text-sm text-gray-600 dark:text-gray-400">{t('delDoneText')}</p>
        <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">{t('delDoneText2')}</p>
        <Link
          href="/"
          className="mt-6 inline-flex items-center gap-2 rounded-xl bg-primary-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-primary-600 transition-colors"
        >
          <Home className="w-4 h-4" aria-hidden="true" />
          {t('delDoneHome')}
        </Link>
      </div>
    </section>
  );
}
