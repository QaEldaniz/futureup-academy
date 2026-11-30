'use client';

import { LabApiError } from '@/lib/api';
import { useLab } from '@/lib/lab-context';

/**
 * Error box that always shows the request id — students copy it into «Логи» and attach the log to the bug report (M15).
 * GEN-6 / LOG-2: a server error (5xx) is shown as MSG-36 with the request id and a «Скопировать» button.
 */
export function ErrorNote({ error, testId = 'error' }: { error: unknown; testId?: string }) {
  const { t } = useLab();
  if (!error) return null;
  const e = error instanceof LabApiError ? error : null;
  const serverError = !!e && e.status >= 500;
  const text = serverError ? t('common.serverError', { id: e!.requestId ?? '—' }) : e ? e.message : String((error as Error)?.message ?? error);
  return (
    <div role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-left text-sm text-red-800" data-testid={testId}>
      <p>
        <span className="font-semibold">{t('common.error')}:</span> <span data-testid={`${testId}-message`}>{text}</span>
        {e && !serverError ? (
          <span className="ml-1 font-mono text-xs text-red-600" data-testid={`${testId}-code`}>
            ({e.code})
          </span>
        ) : null}
      </p>
      {e?.requestId ? (
        <p className="mt-1 flex items-center gap-2 font-mono text-[11px] text-red-700/80">
          {t('common.requestId')}: <span data-testid={`${testId}-request-id`}>{e.requestId}</span>
          <button
            type="button"
            className="rounded border border-red-200 px-1.5 py-0.5 font-sans text-[11px] hover:bg-red-100"
            onClick={() => void navigator.clipboard?.writeText(e.requestId ?? '').catch(() => undefined)}
            data-testid={`${testId}-copy`}
          >
            {t('common.copy')}
          </button>
        </p>
      ) : null}
    </div>
  );
}
