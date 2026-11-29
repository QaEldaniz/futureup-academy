import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import { kv } from './kv';

/** Brand colors from apps/web/src/app/globals.css (primary = navy, secondary = red). */
export const brand = {
  navy50: '#E8EDF5',
  navy100: '#C5D0E6',
  navy300: '#7189BF',
  navy400: '#4A66A8',
  navy500: '#1B2A4A',
  navy700: '#131E38',
  navy900: '#0B1224',
  red400: '#EE6876',
  red500: '#CC2030',
  red600: '#B81C2B',
} as const;

export interface Palette {
  scheme: 'dark' | 'light';
  bg: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  text: string;
  textMuted: string;
  textFaint: string;
  primary: string;
  onPrimary: string;
  accent: string;
  success: string;
  successBg: string;
  warning: string;
  warningBg: string;
  danger: string;
  dangerBg: string;
  info: string;
  infoBg: string;
  overlay: string;
}

const dark: Palette = {
  scheme: 'dark',
  bg: brand.navy900,
  surface: '#121C33',
  surfaceAlt: '#1A2744',
  border: '#24345A',
  text: '#F3F5FA',
  textMuted: '#A9B6D3',
  textFaint: '#6E7FA6',
  primary: brand.red500,
  onPrimary: '#FFFFFF',
  accent: '#8FA4D6',
  success: '#34D399',
  successBg: 'rgba(52,211,153,0.14)',
  warning: '#FBBF24',
  warningBg: 'rgba(251,191,36,0.14)',
  danger: '#F87171',
  dangerBg: 'rgba(248,113,113,0.14)',
  info: '#60A5FA',
  infoBg: 'rgba(96,165,250,0.14)',
  overlay: 'rgba(5,9,20,0.72)',
};

const light: Palette = {
  scheme: 'light',
  bg: '#F4F6FB',
  surface: '#FFFFFF',
  surfaceAlt: brand.navy50,
  border: '#D9E0EC',
  text: brand.navy900,
  textMuted: '#4A5A7A',
  textFaint: '#8693AE',
  primary: brand.red500,
  onPrimary: '#FFFFFF',
  accent: brand.navy500,
  success: '#059669',
  successBg: '#D1FAE5',
  warning: '#B45309',
  warningBg: '#FEF3C7',
  danger: '#DC2626',
  dangerBg: '#FEE2E2',
  info: '#2563EB',
  infoBg: '#DBEAFE',
  overlay: 'rgba(11,18,36,0.55)',
};

export const radius = { sm: 8, md: 12, lg: 16, xl: 22, pill: 999 } as const;
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const font = { xs: 12, sm: 14, md: 16, lg: 18, xl: 22, xxl: 28 } as const;

export type ThemeMode = 'dark' | 'light' | 'system';
const KEY = 'settings.theme';

interface ThemeCtx {
  c: Palette;
  mode: ThemeMode;
  setMode: (m: ThemeMode) => void;
}

const Ctx = createContext<ThemeCtx>({ c: dark, mode: 'dark', setMode: () => {} });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [mode, setModeState] = useState<ThemeMode>(() => {
    const v = kv().get(KEY);
    return v === 'light' || v === 'system' || v === 'dark' ? v : 'dark'; // dark by default
  });
  const setMode = useCallback((m: ThemeMode) => {
    setModeState(m);
    kv().set(KEY, m);
  }, []);
  const scheme = mode === 'system' ? (system === 'light' ? 'light' : 'dark') : mode;
  const value = useMemo(() => ({ c: scheme === 'light' ? light : dark, mode, setMode }), [scheme, mode, setMode]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme() {
  return useContext(Ctx);
}
