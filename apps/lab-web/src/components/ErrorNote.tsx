'use client';

import { LabApiError } from '@/lib/api';
import { useLab } from '@/lib/lab-context';

/**
 * Error box that always shows the request id — students copy it into GET /api/lab/logs
 * and attach the log to the bug report (M15).
 */
export function ErrorNote({ error, testId = 'error' }: { error: unknown; testId?: string }) {
  const { t } = useLab();
  if (!error) return null;
  const e = error instanceof LabApiError ? error : null;
  return (
    <div role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-left text-sm text-red-800" data-testid={testId}>
      <p>
        <span className="font-semibold">{t('common.error')}:</span>{' '}
        <span data-testid={`${testId}-message`}>{e ? e.message : String((error as Error)?.message ?? error)}</span>
        {e ? (
          <span className="ml-1 font-mono text-xs text-red-600" data-testid={`${testId}-code`}>
            ({e.code})
          </span>
        ) : null}
      </p>
      {e?.requestId ? (
        <p className="mt-1 font-mono text-[11px] text-red-700/80">
          {t('common.requestId')}: <span data-testid={`${testId}-request-id`}>{e.requestId}</span>
        </p>
      ) : null}
    </div>
  );
}
