'use client';

import { FlaskConical, Info } from 'lucide-react';
import { useLmsT } from '@/hooks/useLmsT';
import type { AiCapabilities } from '@/hooks/useAiCapabilities';

const fmt = (d?: string | null) => {
  if (!d) return null;
  const x = new Date(d);
  return `${x.toLocaleDateString()} ${x.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
};

/** Small "Model (local test)" select — rendered only while the API runs on the claude-cli provider. */
export function TestModelSelect({ caps, value, onChange }: { caps: AiCapabilities; value: string; onChange: (m: string) => void }) {
  const { t } = useLmsT();
  if (!caps.localCliProvider || caps.testModels.length === 0) return null;
  return (
    <label className="inline-flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-400" data-track="ai-test-model">
      <FlaskConical className="w-3.5 h-3.5" /> {t('aiTestModel')}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="px-1.5 py-1 rounded-md border border-amber-300 dark:border-amber-700 bg-white dark:bg-gray-800 text-[11px] text-gray-700 dark:text-gray-200"
      >
        <option value="">{t('aiTestModelDefault')}</option>
        {caps.testModels.map((m) => <option key={m} value={m}>{m.charAt(0).toUpperCase() + m.slice(1)}</option>)}
      </select>
    </label>
  );
}

/** «Аналитику обновляет руководство школы» + last update time — shown instead of the generate buttons. */
export function RunByManagementNote({ text, updatedAt, className = '' }: { text?: string; updatedAt?: string | null; className?: string }) {
  const { t } = useLmsT();
  const when = fmt(updatedAt);
  return (
    <p className={`inline-flex items-start gap-1.5 text-xs text-gray-500 dark:text-gray-400 ${className}`}>
      <Info className="w-3.5 h-3.5 mt-0.5 shrink-0" />
      <span>
        {text || t('aiRunByManagement')}
        {updatedAt !== undefined && <span className="block text-[11px] text-gray-500 dark:text-gray-400">{when ? t('aiLastUpdated', { date: when }) : t('aiNotUpdatedYet')}</span>}
      </span>
    </p>
  );
}
