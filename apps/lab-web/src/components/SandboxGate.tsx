'use client';

import { useState, type ReactNode } from 'react';
import { useLab } from '@/lib/lab-context';
import { ErrorNote } from './ErrorNote';

/** Without a tenant token the shop has no data: explain how to open the stand (LMS) or create a dev sandbox. */
export function SandboxGate({ children }: { children: ReactNode }) {
  const { tenant, ready, t, createDevTenant } = useLab();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  if (!ready && tenant === null) {
    return (
      <div className="py-20 text-center text-gray-500" data-testid="loading">
        {t('common.loading')}
      </div>
    );
  }
  if (tenant === false) {
    const devAllowed = process.env.NEXT_PUBLIC_LAB_DEV_TENANTS !== 'false';
    return (
      <div className="mx-auto max-w-lg py-12" data-testid="sandbox-gate">
        <div className="card p-6 text-center">
          <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-brand-100 text-2xl">🧪</div>
          <h1 className="mb-2 text-xl font-bold">{t('sandbox.title')}</h1>
          <p className="mb-5 text-sm text-gray-600">{t('sandbox.text')}</p>
          {devAllowed ? (
            <button
              type="button"
              className="btn-primary"
              disabled={busy}
              data-testid="sandbox-create"
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  await createDevTenant();
                } catch (e) {
                  setError(e);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? t('common.loading') : t('sandbox.create')}
            </button>
          ) : null}
          <ErrorNote error={error} />
        </div>
      </div>
    );
  }
  return <>{children}</>;
}
