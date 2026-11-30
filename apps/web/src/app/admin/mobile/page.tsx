'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Lock, Settings2, Smartphone, UserX } from 'lucide-react';
import { useAuthStore } from '@/stores/auth';
import { getAdminT } from '@/lib/admin-translations';
import { cn } from '@/lib/utils';
import { isFullAdmin } from '@/components/admin/ceo/shared';
import { AppConfigEditor } from '@/components/admin/mobile/AppConfigEditor';
import { DevicesPanel } from '@/components/admin/mobile/DevicesPanel';
import { DeleteRequestsPanel } from '@/components/admin/mobile/DeleteRequestsPanel';
import { type DevicesSummary, card, errorText, mobileApi } from '@/components/admin/mobile/shared';

/**
 * «Мобильное приложение»: app config (GET /api/app/config), devices, test push, account deletion requests.
 * ADMIN / SUPER_ADMIN only (the API refuses everyone else; the CEO is kept on /admin/ceo by AdminAuthGuard).
 */

type Tab = 'config' | 'devices' | 'delete-requests';
const TABS: Tab[] = ['config', 'devices', 'delete-requests'];

export default function AdminMobilePage() {
  const { user, adminLocale } = useAuthStore();
  const locale = adminLocale || 'az';
  const t = useMemo(() => getAdminT('mobile', locale), [locale]);
  const tc = useMemo(() => getAdminT('common', locale), [locale]);
  const allowed = isFullAdmin(user);

  const [tab, setTab] = useState<Tab>('config');
  const [summary, setSummary] = useState<DevicesSummary | null>(null);
  const [summaryError, setSummaryError] = useState('');
  const [pending, setPending] = useState<number | null>(null);

  // #devices / #delete-requests open that tab directly
  useEffect(() => {
    const h = window.location.hash.slice(1) as Tab;
    if (TABS.includes(h)) setTab(h);
  }, []);

  const loadSummary = useCallback(async () => {
    try {
      setSummary((await mobileApi<{ data: DevicesSummary }>('/admin/mobile/devices/summary')).data);
      setSummaryError('');
    } catch (e) {
      setSummaryError(errorText(e, t));
    }
  }, [t]);

  useEffect(() => { if (allowed) loadSummary(); }, [allowed, loadSummary]);

  const choose = (next: Tab) => {
    setTab(next);
    window.history.replaceState(null, '', next === 'config' ? window.location.pathname : `#${next}`);
  };

  if (!allowed) {
    return (
      <div className={cn(card, 'max-w-xl mx-auto text-center py-10')}>
        <Lock className="w-8 h-8 text-gray-500 dark:text-gray-400 mx-auto mb-3" />
        <p className="text-sm text-gray-700 dark:text-gray-300">{t.noAccess}</p>
      </div>
    );
  }

  const tabs: Array<{ id: Tab; label: string; icon: typeof Smartphone; badge?: number | null }> = [
    { id: 'config', label: t.tabConfig, icon: Settings2 },
    { id: 'devices', label: t.tabDevices, icon: Smartphone, badge: summary?.totalDevices ?? null },
    { id: 'delete-requests', label: t.tabDeletion, icon: UserX, badge: pending },
  ];

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-3">
          <span className="w-10 h-10 rounded-xl bg-gradient-to-br from-primary-500 to-secondary-600 flex items-center justify-center">
            <Smartphone className="w-5 h-5 text-white" />
          </span>
          {t.navTitle}
        </h1>
        <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">{t.pageHint}</p>
      </div>

      <div role="tablist" aria-label={t.navTitle} className="flex flex-wrap gap-2 border-b border-gray-200 dark:border-gray-800/60">
        {tabs.map(({ id, label, icon: Icon, badge }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`panel-${id}`}
            onClick={() => choose(id)}
            className={cn(
              'inline-flex items-center gap-2 px-4 py-2.5 -mb-px text-sm font-medium border-b-2 transition-colors',
              tab === id
                ? 'border-primary-500 text-primary-600 dark:text-primary-300'
                : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white',
            )}
          >
            <Icon className="w-4 h-4" /> {label}
            {badge !== undefined && badge !== null && (
              <span className={cn(
                'text-[11px] px-1.5 py-0.5 rounded-full',
                id === 'delete-requests' && badge > 0 ? 'bg-amber-500/20 text-amber-700 dark:text-amber-500' : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400',
              )}>
                {badge}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* All panels stay mounted: an unsaved config draft survives a tab switch */}
      <div role="tabpanel" id="panel-config" aria-labelledby="tab-config" hidden={tab !== 'config'}>
        <AppConfigEditor t={t} locale={locale} summary={summary} onSaved={loadSummary} />
      </div>
      <div role="tabpanel" id="panel-devices" aria-labelledby="tab-devices" hidden={tab !== 'devices'}>
        <DevicesPanel t={t} tc={tc} locale={locale} summary={summary} summaryError={summaryError} onChanged={loadSummary} />
      </div>
      <div role="tabpanel" id="panel-delete-requests" aria-labelledby="tab-delete-requests" hidden={tab !== 'delete-requests'}>
        <DeleteRequestsPanel t={t} locale={locale} onCounts={setPending} />
      </div>
    </div>
  );
}
