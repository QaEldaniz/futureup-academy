/**
 * Colour theme of the signed-in app (LMS + admin/CEO panel).
 *
 * The public marketing site keeps its own next-themes setup (key "theme", default light);
 * the app has a separate preference so switching one never changes the other.
 *
 * How it is applied: the `dark` class on <html> (Tailwind's `dark:` variant is
 * `&:where(.dark, .dark *)`, see globals.css) plus `color-scheme` for native controls.
 * An inline script in the root layout (APP_THEME_INIT_SCRIPT) sets it before the first
 * paint on app routes, so there is no flash; useAppTheme() keeps it in sync afterwards.
 */

export type AppThemePref = 'light' | 'dark' | 'system';
export type AppResolvedTheme = 'light' | 'dark';

export const APP_THEME_KEY = 'futureup-app-theme';
/** Default for users who never picked a theme: the app looked dark before themes existed. */
export const APP_THEME_DEFAULT: AppThemePref = 'dark';
/** Route prefixes that use the app theme (everything else is the marketing site). */
export const APP_THEME_PATHS = ['/lms', '/admin', '/view-as'];

const EVENT = 'futureup-app-theme-change';

export function isAppThemePath(pathname: string): boolean {
  return APP_THEME_PATHS.some((p) => pathname === p || pathname.startsWith(p + '/'));
}

export function readAppThemePref(): AppThemePref {
  try {
    const v = window.localStorage.getItem(APP_THEME_KEY);
    if (v === 'light' || v === 'dark' || v === 'system') return v;
  } catch { /* storage blocked: fall back to the default */ }
  return APP_THEME_DEFAULT;
}

export function resolveAppTheme(pref: AppThemePref): AppResolvedTheme {
  if (pref !== 'system') return pref;
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyAppTheme(resolved: AppResolvedTheme) {
  const root = document.documentElement;
  root.classList.toggle('dark', resolved === 'dark');
  root.classList.toggle('light', resolved === 'light');
  root.style.colorScheme = resolved;
}

export function writeAppThemePref(pref: AppThemePref) {
  try {
    window.localStorage.setItem(APP_THEME_KEY, pref);
  } catch { /* not persisted (private mode) — still applied for this page */ }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: pref }));
}

export function subscribeAppThemePref(cb: (pref: AppThemePref) => void): () => void {
  const onLocal = (e: Event) => cb((e as CustomEvent<AppThemePref>).detail);
  // Other tabs: keep every open LMS/admin tab on the same theme
  const onStorage = (e: StorageEvent) => { if (e.key === APP_THEME_KEY) cb(readAppThemePref()); };
  window.addEventListener(EVENT, onLocal);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(EVENT, onLocal);
    window.removeEventListener('storage', onStorage);
  };
}

/**
 * Runs in <head> before the body paints. Kept dependency-free and tiny; mirrors the
 * functions above (key, default, route prefixes).
 */
export const APP_THEME_INIT_SCRIPT = `(function(){try{var p=location.pathname;var a=${JSON.stringify(APP_THEME_PATHS)};var m=false;for(var i=0;i<a.length;i++){if(p===a[i]||p.indexOf(a[i]+'/')===0){m=true;break;}}if(!m)return;var v=null;try{v=localStorage.getItem(${JSON.stringify(APP_THEME_KEY)});}catch(e){}if(v!=='light'&&v!=='dark'&&v!=='system')v=${JSON.stringify(APP_THEME_DEFAULT)};var d=v==='dark'||(v==='system'&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches);var r=document.documentElement;r.classList.toggle('dark',d);r.classList.toggle('light',!d);r.style.colorScheme=d?'dark':'light';}catch(e){}})();`;
