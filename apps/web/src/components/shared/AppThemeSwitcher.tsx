'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Sun, Moon, Monitor, Check } from 'lucide-react';
import {
  type AppThemePref, type AppResolvedTheme,
  APP_THEME_DEFAULT, readAppThemePref, resolveAppTheme, applyAppTheme, writeAppThemePref, subscribeAppThemePref,
} from '@/lib/app-theme';

/**
 * Theme preference of the LMS / admin panel. Call it once in a layout (it applies the theme
 * to <html> and follows the OS setting while "system" is chosen); any component may call it
 * to read or change the preference.
 */
export function useAppTheme(): { pref: AppThemePref; resolved: AppResolvedTheme; setPref: (p: AppThemePref) => void } {
  const [pref, setPrefState] = useState<AppThemePref>(APP_THEME_DEFAULT);
  const [resolved, setResolved] = useState<AppResolvedTheme>(resolveAppTheme(APP_THEME_DEFAULT));

  useEffect(() => {
    const sync = (p: AppThemePref) => {
      const r = resolveAppTheme(p);
      setPrefState(p);
      setResolved(r);
      applyAppTheme(r);
    };
    sync(readAppThemePref());
    const unsub = subscribeAppThemePref(sync);
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onOs = () => { if (readAppThemePref() === 'system') sync('system'); };
    mq?.addEventListener?.('change', onOs);
    return () => {
      unsub();
      mq?.removeEventListener?.('change', onOs);
    };
  }, []);

  const setPref = useCallback((p: AppThemePref) => writeAppThemePref(p), []);
  return { pref, resolved, setPref };
}

export interface AppThemeLabels {
  theme: string;
  light: string;
  dark: string;
  system: string;
}

const OPTIONS: { value: AppThemePref; icon: typeof Sun }[] = [
  { value: 'light', icon: Sun },
  { value: 'dark', icon: Moon },
  { value: 'system', icon: Monitor },
];

/** Header button: Light / Dark / System menu. */
export function AppThemeSwitcher({ labels, className = '' }: { labels: AppThemeLabels; className?: string }) {
  const { pref, resolved, setPref } = useAppTheme();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const Icon = pref === 'system' ? Monitor : resolved === 'dark' ? Moon : Sun;

  return (
    <div ref={ref} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={labels.theme}
        title={labels.theme}
        className="flex items-center justify-center w-10 h-10 rounded-lg text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 hover:text-gray-900 dark:hover:text-white transition-colors"
      >
        <Icon className="w-5 h-5" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full mt-1 min-w-[160px] bg-white dark:bg-gray-800 rounded-xl shadow-lg border border-gray-200 dark:border-gray-700 overflow-hidden z-50">
          {OPTIONS.map(({ value, icon: OptIcon }) => {
            const active = pref === value;
            return (
              <button
                key={value}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => { setPref(value); setOpen(false); }}
                className={`w-full flex items-center gap-2.5 px-3 py-3 sm:py-2.5 text-sm transition-colors ${
                  active
                    ? 'bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300 font-medium'
                    : 'text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700'
                }`}
              >
                <OptIcon className="w-4 h-4" />
                <span className="flex-1 text-left">{labels[value]}</span>
                {active && <Check className="w-4 h-4" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
