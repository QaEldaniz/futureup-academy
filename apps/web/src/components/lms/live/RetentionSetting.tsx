'use client';

import { useEffect, useState } from 'react';
import { liveFetch, fmtBytes } from '@/lib/live';
import { useLmsT } from '@/hooks/useLmsT';

const OPTIONS = [null, 30, 90, 180, 365];

/** Per-course retention of lesson recordings (null = forever). */
export default function RetentionSetting({ courseId, canEdit }: { courseId: string; canEdit: boolean }) {
  const { t } = useLmsT();
  const [value, setValue] = useState<number | null | undefined>(undefined);
  const [free, setFree] = useState<number | null>(null);
  useEffect(() => {
    liveFetch(`/courses/${courseId}/recording-settings`).then((r) => {
      if (r.ok && r.data) { setValue(r.data.retentionDays); setFree(r.data.freeDiskBytes); }
    });
  }, [courseId]);
  if (value === undefined) return null;
  const save = async (v: number | null) => {
    setValue(v);
    await liveFetch(`/courses/${courseId}/recording-settings`, { method: 'PUT', body: JSON.stringify({ retentionDays: v }) });
  };
  const opts = OPTIONS.includes(value) ? OPTIONS : [...OPTIONS, value];
  return (
    <label className="flex flex-wrap items-center gap-2 text-xs text-gray-500 dark:text-gray-400" title={t('liveRetentionHint')}>
      {t('liveRetention')}:
      <select disabled={!canEdit} value={value === null ? '' : String(value)} onChange={(e) => save(e.target.value ? Number(e.target.value) : null)}
        className="px-2 py-1 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white" data-testid="retention">
        {opts.map((o) => <option key={String(o)} value={o === null ? '' : String(o)}>{o === null ? t('liveRetentionForever') : t('liveRetentionDays', { n: o })}</option>)}
      </select>
      {free !== null && <span className="text-gray-500 dark:text-gray-400">· {fmtBytes(free)}</span>}
    </label>
  );
}
