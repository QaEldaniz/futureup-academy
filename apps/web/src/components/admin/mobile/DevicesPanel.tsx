'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, BellRing, ChevronLeft, ChevronRight, ExternalLink, Loader2, Search, Smartphone, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { TestPushDialog } from './TestPushDialog';
import {
  type DevicesSummary, type MobileT, type StudentDevicesRow,
  PLATFORM_LABEL, btnGhost, card, compareVersions, dateTime, errorText, fill, input, mobileApi,
} from './shared';

const PAGE_SIZE = 20;

interface ListResponse { data: StudentDevicesRow[]; total: number; page: number; totalPages: number }

function PlatformBadge({ platform }: { platform: string }) {
  return (
    <span className={cn(
      'inline-flex items-center text-[10px] font-semibold px-1.5 py-0.5 rounded',
      platform === 'ios' ? 'bg-sky-500/15 text-sky-700 dark:text-sky-500' : platform === 'android' ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-500' : 'bg-gray-500/15 text-gray-500 dark:text-gray-400',
    )}>
      {PLATFORM_LABEL[platform] || platform}
    </span>
  );
}

export function DevicesPanel({ t, tc, locale, summary, summaryError, onChanged }: {
  t: MobileT;
  /** common admin strings (pagination, test badge) */
  tc: MobileT;
  locale: string;
  summary: DevicesSummary | null;
  summaryError: string;
  /** reloads the summary (after a test push removed dead tokens) */
  onChanged: () => void;
}) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [platform, setPlatform] = useState('');
  const [version, setVersion] = useState('');
  const [page, setPage] = useState(1);
  const [list, setList] = useState<ListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pushRow, setPushRow] = useState<StudentDevicesRow | null>(null);
  const listRef = useRef<HTMLElement>(null);

  // search as you type, 300 ms after the last key
  useEffect(() => {
    const id = setTimeout(() => { setQuery(search.trim()); setPage(1); }, 300);
    return () => clearTimeout(id);
  }, [search]);

  const seq = useRef(0);

  const load = useCallback(async () => {
    const my = ++seq.current;
    setLoading(true);
    setError('');
    const qs = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
    if (query) qs.set('search', query);
    if (platform) qs.set('platform', platform);
    if (version) qs.set('appVersion', version);
    try {
      const r = await mobileApi<ListResponse>(`/admin/mobile/devices?${qs}`);
      if (my === seq.current) setList(r); // ignore answers of older searches
    } catch (e) {
      if (my === seq.current) setError(errorText(e, t));
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, [page, query, platform, version, t]);

  useEffect(() => { load(); }, [load]);

  const pickVersion = (v: string | null) => {
    setVersion(v ?? 'unknown');
    setPage(1);
    listRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const filtered = !!(query || platform || version);

  return (
    <div className="space-y-4">
      {/* Summary */}
      {summaryError && <p className="text-sm text-red-600 dark:text-red-500">{summaryError}</p>}
      {summary && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className={card}>
              <p className="text-sm text-gray-500 dark:text-gray-400 flex items-center gap-2"><Smartphone className="w-4 h-4 text-primary-500" /> {t.devicesCount}</p>
              <p className="text-3xl font-bold text-gray-900 dark:text-white mt-2" data-testid="total-devices">{summary.totalDevices}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                {summary.totalStudents} {t.studentsCount}
                {summary.testStudents > 0 && ` · ${fill(t.includesTest, { n: summary.testStudents })}`}
              </p>
            </div>
            <div className={card}>
              <p className="text-sm text-gray-500 dark:text-gray-400">{t.active7d}</p>
              <p className="text-3xl font-bold text-gray-900 dark:text-white mt-2">{summary.activeLast7d}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{t.active30d}: {summary.activeLast30d}</p>
            </div>
            <div className={card}>
              <p className="text-sm text-gray-500 dark:text-gray-400">{t.lastSeen}</p>
              <p className="text-base font-semibold text-gray-900 dark:text-white mt-3">{dateTime(summary.lastSeenAt, locale)}</p>
              <div className="flex flex-wrap gap-2 mt-2">
                {summary.byPlatform.map((p) => (
                  <span key={p.platform} className="inline-flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
                    <PlatformBadge platform={p.platform} /> {p.devices}
                  </span>
                ))}
              </div>
            </div>
            <div className={cn(card, summary.belowMinVersion.devices > 0 && 'border-amber-500/40')}>
              <p className="text-sm text-gray-500 dark:text-gray-400 flex items-center gap-2">
                <AlertTriangle className={cn('w-4 h-4', summary.belowMinVersion.devices > 0 ? 'text-amber-700 dark:text-amber-500' : 'text-gray-500 dark:text-gray-400')} /> {t.belowMin} {summary.minVersion}
              </p>
              <p className={cn('text-3xl font-bold mt-2', summary.belowMinVersion.devices > 0 ? 'text-amber-700 dark:text-amber-500' : 'text-gray-900 dark:text-white')}>
                {summary.belowMinVersion.devices}
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                {summary.belowMinVersion.students} {t.studentsCount}
                {summary.unknownVersion > 0 && ` · ${fill(t.unknownVersionCount, { n: summary.unknownVersion })}`}
              </p>
            </div>
          </div>

          {/* By version */}
          {summary.byVersion.length > 0 && (
            <section className={card} aria-labelledby="dev-versions">
              <h2 id="dev-versions" className="font-semibold text-gray-900 dark:text-white">{t.byVersion}</h2>
              <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">{t.byVersionHint}</p>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-gray-500 dark:text-gray-400 border-b border-gray-100 dark:border-gray-800">
                      <th className="py-2 pr-4 font-medium">{t.version}</th>
                      <th className="py-2 pr-4 font-medium">iOS</th>
                      <th className="py-2 pr-4 font-medium">Android</th>
                      <th className="py-2 pr-4 font-medium">{t.devicesCount}</th>
                      <th className="py-2 pr-4 font-medium">{t.student}</th>
                      <th className="py-2 font-medium">{t.lastSeen}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.byVersion.map((v) => {
                      const key = v.appVersion ?? 'unknown';
                      const old = v.appVersion !== null && compareVersions(v.appVersion, summary.minVersion) < 0;
                      return (
                        <tr
                          key={key}
                          onClick={() => pickVersion(v.appVersion)}
                          className={cn('border-b border-gray-50 dark:border-gray-800/50 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800/40', version === key && 'bg-primary-500/10')}
                        >
                          <td className="py-2 pr-4 font-mono text-gray-900 dark:text-white">
                            <button type="button" className="hover:text-primary-500" onClick={(e) => { e.stopPropagation(); pickVersion(v.appVersion); }}>
                              {v.appVersion ?? t.unknownVersion}
                            </button>
                            {old && <AlertTriangle className="inline w-3.5 h-3.5 ml-1.5 text-amber-700 dark:text-amber-500" aria-label={t.belowMin} />}
                          </td>
                          <td className="py-2 pr-4 text-gray-700 dark:text-gray-300">{v.platforms.ios || '—'}</td>
                          <td className="py-2 pr-4 text-gray-700 dark:text-gray-300">{v.platforms.android || '—'}</td>
                          <td className="py-2 pr-4 text-gray-700 dark:text-gray-300">{v.devices}</td>
                          <td className="py-2 pr-4 text-gray-700 dark:text-gray-300">{v.students}</td>
                          <td className="py-2 text-gray-500 dark:text-gray-400">{dateTime(v.lastSeenAt, locale)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}

      {/* Students with devices */}
      <section ref={listRef} className={card} aria-label={t.devicesCol}>
        <div className="flex flex-col md:flex-row md:items-center gap-3 mb-4">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-gray-500 dark:text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t.searchPlaceholder}
              aria-label={t.searchPlaceholder}
              className={cn(input, 'pl-9')}
            />
          </div>
          <select value={platform} onChange={(e) => { setPlatform(e.target.value); setPage(1); }} aria-label={t.allPlatforms} className={cn(input, 'md:w-44')}>
            <option value="">{t.allPlatforms}</option>
            <option value="ios">iOS</option>
            <option value="android">Android</option>
          </select>
          <select value={version} onChange={(e) => { setVersion(e.target.value); setPage(1); }} aria-label={t.allVersions} className={cn(input, 'md:w-44')}>
            <option value="">{t.allVersions}</option>
            {summary?.byVersion.map((v) => (
              <option key={v.appVersion ?? 'unknown'} value={v.appVersion ?? 'unknown'}>{v.appVersion ?? t.unknownVersion}</option>
            ))}
          </select>
          {filtered && (
            <button type="button" className={btnGhost} onClick={() => { setSearch(''); setQuery(''); setPlatform(''); setVersion(''); setPage(1); }}>
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {error && <p className="text-sm text-red-600 dark:text-red-500">{error}</p>}
        {loading && !list && <Loader2 className="w-6 h-6 animate-spin text-primary-500" />}
        {list && list.total === 0 && !loading && (
          filtered
            ? <p className="text-sm text-gray-500 dark:text-gray-400 py-6 text-center">{t.noMatches}</p>
            : (
              <div className="py-10 text-center">
                <Smartphone className="w-10 h-10 text-gray-300 dark:text-gray-600 mx-auto mb-3" />
                <p className="text-sm font-medium text-gray-900 dark:text-white">{t.noDevices}</p>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{t.noDevicesHint}</p>
              </div>
            )
        )}

        {list && list.data.length > 0 && (
          <ul className={cn('divide-y divide-gray-100 dark:divide-gray-800', loading && 'opacity-60')} data-testid="device-rows">
            {list.data.map((row) => (
              <li key={row.student.id} className="py-3 flex flex-col lg:flex-row lg:items-start gap-3">
                <div className="lg:w-72 min-w-0">
                  <p className="text-sm font-medium text-gray-900 dark:text-white truncate flex items-center gap-2">
                    {row.student.name}
                    {row.student.isTest && <span className="text-[10px] px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-600 dark:text-violet-500">{tc.testBadge}</span>}
                    {!row.student.isActive && <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-500/15 text-red-600 dark:text-red-500">{t.deactivated}</span>}
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{row.student.email}</p>
                  <Link href={`/admin/students/${row.student.id}/edit`} className="text-xs text-primary-600 dark:text-primary-300 hover:underline inline-flex items-center gap-1 mt-1">
                    {t.openStudent} <ExternalLink className="w-3 h-3" />
                  </Link>
                </div>
                <ul className="flex-1 space-y-1.5">
                  {row.devices.map((d) => (
                    <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600 dark:text-gray-400">
                      <PlatformBadge platform={d.platform} />
                      <span className="font-mono text-gray-900 dark:text-white">{d.appVersion ?? t.unknownVersion}</span>
                      <span className="uppercase">{d.locale}</span>
                      <span>{t.lastSeen}: {dateTime(d.lastSeenAt, locale)}</span>
                      <span className="font-mono text-gray-500 dark:text-gray-400" title={d.token}>{d.token}</span>
                    </li>
                  ))}
                </ul>
                <button type="button" onClick={() => setPushRow(row)} className={cn(btnGhost, 'self-start border border-gray-200 dark:border-gray-700/60')}>
                  <BellRing className="w-4 h-4" /> {t.testPush}
                </button>
              </li>
            ))}
          </ul>
        )}

        {list && list.totalPages > 1 && (
          <div className="flex items-center justify-end gap-2 mt-4 text-sm text-gray-500 dark:text-gray-400">
            <button type="button" className={btnGhost} disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label={tc.previous}>
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span>{tc.page} {list.page} {tc.of} {list.totalPages}</span>
            <button type="button" className={btnGhost} disabled={page >= list.totalPages} onClick={() => setPage((p) => p + 1)} aria-label={tc.next}>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </section>

      {pushRow && (
        <TestPushDialog
          t={t}
          row={pushRow}
          onClose={() => setPushRow(null)}
          onSent={() => { load(); onChanged(); }}
        />
      )}
    </div>
  );
}
