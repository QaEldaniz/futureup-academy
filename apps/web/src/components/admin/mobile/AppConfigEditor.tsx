'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Flag, Link2, Loader2, Plus, RefreshCw, Save, Tag, Trash2, Undo2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  type AppConfig, type ConfigView, type DevicesSummary, type MobileT,
  SEMVER, FEATURE_KEY, MAX_FEATURES, belowVersion, btnGhost, btnPrimary, card, compareVersions, dateTime, errorText, fill,
  input, inputError, isStoreUrl, mobileApi,
} from './shared';

/** Store hosts the links usually point to (only a hint, any https link is accepted). */
const STORE_HOSTS: Record<'ios' | 'android', string[]> = {
  ios: ['apps.apple.com', 'testflight.apple.com'],
  android: ['play.google.com'],
};

const sameConfig = (a: AppConfig, b: AppConfig) =>
  a.minVersion === b.minVersion && a.latestVersion === b.latestVersion
  && a.storeUrls.ios === b.storeUrls.ios && a.storeUrls.android === b.storeUrls.android
  && Object.keys(a.features).length === Object.keys(b.features).length
  && Object.entries(a.features).every(([k, v]) => b.features[k] === v);

function trimmed(c: AppConfig): AppConfig {
  return {
    minVersion: c.minVersion.trim(),
    latestVersion: c.latestVersion.trim(),
    storeUrls: { ios: c.storeUrls.ios.trim(), android: c.storeUrls.android.trim() },
    features: c.features,
  };
}

function Toggle({ on, onChange, labelOn, labelOff, id }: { on: boolean; onChange: (v: boolean) => void; labelOn: string; labelOff: string; id: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-labelledby={id}
      onClick={() => onChange(!on)}
      className="inline-flex items-center gap-2 text-xs font-medium"
    >
      <span className={cn('relative w-9 h-5 rounded-full transition-colors', on ? 'bg-emerald-500' : 'bg-gray-300 dark:bg-gray-700')}>
        <span className={cn('absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform', on && 'translate-x-4')} />
      </span>
      <span className={cn('w-10 text-left', on ? 'text-emerald-700 dark:text-emerald-500' : 'text-gray-500 dark:text-gray-400')}>{on ? labelOn : labelOff}</span>
    </button>
  );
}

export function AppConfigEditor({ t, locale, summary, onSaved }: {
  t: MobileT;
  locale: string;
  summary: DevicesSummary | null;
  /** after a save: the device summary counts devices below the (new) minVersion */
  onSaved?: () => void;
}) {
  const [view, setView] = useState<ConfigView | null>(null);
  const [draft, setDraft] = useState<AppConfig | null>(null);
  const [live, setLive] = useState<AppConfig | null>(null);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saved, setSaved] = useState(false);
  const [newFlag, setNewFlag] = useState('');

  const loadLive = useCallback(async () => {
    try {
      // no-store: the public endpoint is cacheable for 5 minutes, the admin wants the current value
      const r = await mobileApi<{ data: AppConfig }>('/app/config', { cache: 'no-store' });
      setLive(r.data);
    } catch {
      setLive(null);
    }
  }, []);

  useEffect(() => {
    mobileApi<{ data: ConfigView }>('/admin/mobile/config')
      .then((r) => { setView(r.data); setDraft(structuredClone(r.data.config)); })
      .catch((e) => setLoadError(errorText(e, t)));
    loadLive();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const current = view?.config;
  const defaults = view?.defaults;
  const d = useMemo(() => (draft ? trimmed(draft) : null), [draft]);

  const errors = useMemo(() => {
    if (!d) return {} as Record<string, string>;
    const e: Record<string, string> = {};
    if (!SEMVER.test(d.minVersion)) e.minVersion = t.semverError;
    if (!SEMVER.test(d.latestVersion)) e.latestVersion = t.semverError;
    else if (!e.minVersion && compareVersions(d.latestVersion, d.minVersion) < 0) e.latestVersion = t.latestBelowMin;
    if (!isStoreUrl(d.storeUrls.ios)) e.ios = t.storeUrlError;
    if (!isStoreUrl(d.storeUrls.android)) e.android = t.storeUrlError;
    return e;
  }, [d, t]);

  const hostHint = (p: 'ios' | 'android') => {
    const v = d?.storeUrls[p];
    if (!v || errors[p]) return null;
    try {
      const host = new URL(v).hostname;
      return STORE_HOSTS[p].includes(host) ? null : fill(t.storeHostWarning, { host: STORE_HOSTS[p][0] });
    } catch { return null; }
  };

  const newFlagKey = newFlag.trim();
  const newFlagError = !newFlagKey ? ''
    : !FEATURE_KEY.test(newFlagKey) ? t.flagKeyError
      : draft && newFlagKey in draft.features ? t.flagExists
        : draft && Object.keys(draft.features).length >= MAX_FEATURES ? t.tooManyFlags : '';

  const dirty = !!(d && current && !sameConfig(d, current));
  const valid = Object.keys(errors).length === 0;
  // raising minVersion forces the devices on older versions to update
  const forced = d && current && SEMVER.test(d.minVersion) && compareVersions(d.minVersion, current.minVersion) > 0
    ? belowVersion(summary, d.minVersion) : { devices: 0, students: 0 };

  const flagKeys = useMemo(() => {
    if (!draft || !defaults) return [];
    const builtIn = Object.keys(defaults.features);
    return [...builtIn, ...Object.keys(draft.features).filter((k) => !builtIn.includes(k))];
  }, [draft, defaults]);

  const update = (fn: (c: AppConfig) => AppConfig) => {
    setDraft((c) => (c ? fn(structuredClone(c)) : c));
    setSaved(false);
    setSaveError('');
  };

  const addFlag = () => {
    if (!newFlagKey || newFlagError) return;
    update((c) => ({ ...c, features: { ...c.features, [newFlagKey]: false } }));
    setNewFlag('');
  };

  const save = async () => {
    if (!d || !valid || !dirty) return;
    if (forced.devices > 0 && !window.confirm(`${fill(t.forceUpdateWarning, forced)}\n\n${t.confirmSave}`)) return;
    setSaving(true);
    setSaveError('');
    try {
      const r = await mobileApi<{ data: ConfigView }>('/admin/mobile/config', { method: 'PUT', json: d });
      setView(r.data);
      setDraft(structuredClone(r.data.config));
      setSaved(true);
      onSaved?.();
      await loadLive();
    } catch (e) {
      setSaveError(errorText(e, t));
    } finally {
      setSaving(false);
    }
  };

  if (loadError) return <p className="text-sm text-red-700 dark:text-red-400">{loadError}</p>;
  if (!draft || !view || !defaults) return <Loader2 className="w-6 h-6 animate-spin text-primary-500" />;

  const liveMatches = live && current ? sameConfig(live, current) : null;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
      <div className="xl:col-span-2 space-y-4">
        {/* Versions */}
        <section className={card} aria-labelledby="cfg-versions">
          <h2 id="cfg-versions" className="font-semibold text-gray-900 dark:text-white flex items-center gap-2 mb-4">
            <Tag className="w-4 h-4 text-primary-500" /> {t.versionsTitle}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {(['minVersion', 'latestVersion'] as const).map((k) => (
              <div key={k}>
                <label htmlFor={`cfg-${k}`} className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">
                  {k === 'minVersion' ? t.minVersion : t.latestVersion}
                </label>
                <input
                  id={`cfg-${k}`}
                  value={draft[k]}
                  onChange={(e) => update((c) => ({ ...c, [k]: e.target.value }))}
                  placeholder="1.0.0"
                  inputMode="decimal"
                  autoComplete="off"
                  aria-invalid={!!errors[k]}
                  className={cn(input, 'font-mono', errors[k] && inputError)}
                />
                {errors[k]
                  ? <p className="text-xs text-red-700 dark:text-red-400 mt-1.5">{errors[k]}</p>
                  : <p className="text-xs text-gray-500 dark:text-gray-400 mt-1.5">{k === 'minVersion' ? t.minVersionHint : t.latestVersionHint}</p>}
              </div>
            ))}
          </div>
          {forced.devices > 0 && (
            <p className="mt-4 flex items-start gap-2 text-sm text-amber-700 dark:text-amber-500 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3 py-2">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /> {fill(t.forceUpdateWarning, forced)}
            </p>
          )}
        </section>

        {/* Store links */}
        <section className={card} aria-labelledby="cfg-stores">
          <h2 id="cfg-stores" className="font-semibold text-gray-900 dark:text-white flex items-center gap-2 mb-1">
            <Link2 className="w-4 h-4 text-primary-500" /> {t.storeUrlsTitle}
          </h2>
          <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">{t.storeUrlHint}</p>
          <div className="space-y-4">
            {(['ios', 'android'] as const).map((p) => (
              <div key={p}>
                <label htmlFor={`cfg-store-${p}`} className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">
                  {p === 'ios' ? 'App Store (iOS)' : 'Google Play (Android)'}
                </label>
                <input
                  id={`cfg-store-${p}`}
                  type="url"
                  value={draft.storeUrls[p]}
                  onChange={(e) => update((c) => ({ ...c, storeUrls: { ...c.storeUrls, [p]: e.target.value } }))}
                  placeholder={p === 'ios' ? 'https://apps.apple.com/app/id…' : 'https://play.google.com/store/apps/details?id=az.futureup.app'}
                  autoComplete="off"
                  aria-invalid={!!errors[p]}
                  className={cn(input, errors[p] && inputError)}
                />
                {errors[p] && <p className="text-xs text-red-700 dark:text-red-400 mt-1.5">{errors[p]}</p>}
                {hostHint(p) && <p className="text-xs text-amber-700 dark:text-amber-500 mt-1.5">{hostHint(p)}</p>}
              </div>
            ))}
          </div>
        </section>

        {/* Feature flags */}
        <section className={card} aria-labelledby="cfg-flags">
          <h2 id="cfg-flags" className="font-semibold text-gray-900 dark:text-white flex items-center gap-2 mb-1">
            <Flag className="w-4 h-4 text-primary-500" /> {t.featuresTitle}
          </h2>
          <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">{t.featuresHint}</p>
          <ul className="divide-y divide-gray-100 dark:divide-gray-800">
            {flagKeys.map((k) => {
              const builtIn = k in defaults.features;
              const on = k in draft.features ? draft.features[k] : defaults.features[k];
              return (
                <li key={k} className="flex items-center gap-3 py-2.5">
                  <span id={`flag-${k}`} className="font-mono text-sm text-gray-900 dark:text-white break-all min-w-0">{k}</span>
                  {builtIn && (
                    <span title={t.defaultFlagHint} className="shrink-0 whitespace-nowrap text-[10px] px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400">{t.defaultFlag}</span>
                  )}
                  <span className="ml-auto" />
                  <Toggle
                    id={`flag-${k}`}
                    on={on}
                    labelOn={t.on}
                    labelOff={t.off}
                    onChange={(v) => update((c) => ({ ...c, features: { ...c.features, [k]: v } }))}
                  />
                  <button
                    type="button"
                    disabled={builtIn}
                    title={builtIn ? t.defaultFlagHint : t.removeFlag}
                    aria-label={`${t.removeFlag}: ${k}`}
                    onClick={() => update((c) => {
                      const features = { ...c.features };
                      delete features[k];
                      return { ...c, features };
                    })}
                    className="p-1.5 rounded-lg text-gray-500 dark:text-gray-400 hover:text-red-600 dark:hover:text-red-500 hover:bg-red-500/10 disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-gray-400"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="flex items-start gap-2 mt-3">
            <div className="flex-1">
              <input
                value={newFlag}
                onChange={(e) => setNewFlag(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addFlag(); } }}
                placeholder={t.newFlagPlaceholder}
                aria-label={t.newFlagPlaceholder}
                autoComplete="off"
                aria-invalid={!!newFlagError}
                className={cn(input, 'font-mono', newFlagError && inputError)}
              />
              {newFlagError && <p className="text-xs text-red-700 dark:text-red-400 mt-1.5">{newFlagError}</p>}
            </div>
            <button type="button" onClick={addFlag} disabled={!newFlagKey || !!newFlagError} className={btnGhost}>
              <Plus className="w-4 h-4" /> {t.addFlag}
            </button>
          </div>
        </section>

        {/* Save bar */}
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={save} disabled={!dirty || !valid || saving} className={btnPrimary}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            {saving ? t.saving : t.save}
          </button>
          {dirty && (
            <button type="button" onClick={() => { setDraft(structuredClone(view.config)); setSaveError(''); }} className={btnGhost}>
              <Undo2 className="w-4 h-4" /> {t.discard}
            </button>
          )}
          {dirty && !saving && <span className="text-xs text-amber-700 dark:text-amber-500">{t.unsaved}</span>}
          {saved && !dirty && (
            <span role="status" className="text-sm text-emerald-700 dark:text-emerald-500 inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" /> {t.saved}
            </span>
          )}
          {saveError && <span role="alert" className="text-sm text-red-700 dark:text-red-400">{saveError}</span>}
        </div>
      </div>

      {/* Live value */}
      <aside className="space-y-4">
        <section className={card} aria-labelledby="cfg-live">
          <div className="flex items-center justify-between gap-2 mb-1">
            <h2 id="cfg-live" className="font-semibold text-gray-900 dark:text-white">{t.liveTitle}</h2>
            <button type="button" onClick={loadLive} className={btnGhost} aria-label={t.refresh} title={t.refresh}>
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">{t.liveHint}</p>
          {liveMatches !== null && (
            <p className={cn('text-xs mb-2', liveMatches ? 'text-emerald-700 dark:text-emerald-500' : 'text-amber-700 dark:text-amber-500')}>
              {liveMatches ? t.liveMatches : t.liveDiffers}
            </p>
          )}
          <pre data-testid="live-config" className="text-xs font-mono bg-gray-50 dark:bg-gray-950/60 border border-gray-200 dark:border-gray-800 rounded-xl p-3 overflow-x-auto text-gray-800 dark:text-gray-200">
            {live ? JSON.stringify(live, null, 2) : '—'}
          </pre>
        </section>
        <section className={cn(card, 'text-sm')}>
          <p className="text-gray-500 dark:text-gray-400 text-xs mb-1">{t.lastChange}</p>
          {view.lastChange
            ? <p className="text-gray-900 dark:text-white">{dateTime(view.lastChange.at, locale)}{view.lastChange.by ? ` · ${view.lastChange.by}` : ''}</p>
            : <p className="text-gray-500 dark:text-gray-400">{t.neverChanged}</p>}
        </section>
      </aside>
    </div>
  );
}
