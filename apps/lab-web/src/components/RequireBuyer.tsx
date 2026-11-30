'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { useLab } from '@/lib/lab-context';

export function RequireBuyer({ children }: { children: ReactNode }) {
  const { user, ready, t, locale } = useLab();
  if (!ready) return <div className="py-16 text-center text-gray-500">{t('common.loading')}</div>;
  if (!user) {
    return (
      <div className="card mx-auto max-w-md p-6 text-center" data-testid="login-required">
        <p className="mb-4 text-gray-700">{t('auth.required')}</p>
        <div className="flex justify-center gap-2">
          <Link className="btn-primary" href={`/${locale}/login`} data-testid="login-required-login">
            {t('nav.login')}
          </Link>
          <Link className="btn-ghost" href={`/${locale}/register`} data-testid="login-required-register">
            {t('nav.register')}
          </Link>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}

export function StatusPill({ status }: { status: string }) {
  const { t } = useLab();
  const color: Record<string, string> = {
    created: 'bg-gray-100 text-gray-700',
    paid: 'bg-sea-100 text-sea-800',
    assembling: 'bg-amber-100 text-amber-800',
    delivering: 'bg-brand-100 text-brand-800',
    delivered: 'bg-green-100 text-green-800',
    cancelled: 'bg-red-100 text-red-700',
    refunded: 'bg-purple-100 text-purple-800',
  };
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${color[status] ?? 'bg-gray-100'}`} data-testid="order-status" data-status={status}>
      {t(`status.${status}` as Parameters<typeof t>[0])}
    </span>
  );
}
