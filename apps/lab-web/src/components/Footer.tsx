'use client';

import { useState } from 'react';
import { useLab } from '@/lib/lab-context';

export function Footer() {
  const { t, tenant, resetSandbox } = useLab();
  const [done, setDone] = useState(false);
  return (
    <footer className="mt-10 border-t border-orange-100 bg-white" data-testid="footer">
      <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-6 text-sm text-gray-600 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="font-semibold text-ink" data-testid="footer-disclaimer">
            Учебный стенд FutureUp — данные вымышленные
          </p>
          <p className="text-xs">
            {t('footer.disclaimer')}. {t('footer.text')}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <a href="/api/lab/docs" className="text-xs font-semibold text-sea-700 hover:underline" data-testid="footer-api-docs">
            API (Swagger)
          </a>
          {tenant ? (
            <button
              type="button"
              className="btn-ghost text-xs"
              data-testid="sandbox-reset"
              onClick={async () => {
                await resetSandbox();
                setDone(true);
                setTimeout(() => setDone(false), 3000);
              }}
            >
              {done ? t('sandbox.resetDone') : t('sandbox.reset')}
            </button>
          ) : null}
        </div>
      </div>
    </footer>
  );
}
