'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, tokens, type Cart, type Tenant, type User } from './api';
import { formatMoney, translate, type DictKey, type Locale } from '@/i18n/dict';
import type { Features } from './ui-features';

interface LabState {
  locale: Locale;
  t: (key: DictKey, vars?: Record<string, string | number>) => string;
  money: (v: string | number) => string;
  /** null = not loaded yet; false = no sandbox token */
  tenant: Tenant | null | false;
  /** Opaque storefront switches of the tenant's release (lib/ui-features.ts). */
  features: Features;
  user: User | null;
  cartCount: number;
  ready: boolean;
  createDevTenant: () => Promise<void>;
  resetSandbox: () => Promise<void>;
  login: (token: string, user: User) => void;
  logout: () => void;
  refreshCart: (cart?: Cart) => Promise<void>;
}

const Ctx = createContext<LabState | null>(null);

export function LabProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  const [tenant, setTenant] = useState<Tenant | null | false>(null);
  const [user, setUser] = useState<User | null>(null);
  const [cartCount, setCartCount] = useState(0);
  const [ready, setReady] = useState(false);

  const refreshCart = useCallback(async (cart?: Cart) => {
    if (cart) {
      setCartCount(cart.itemsCount);
      return;
    }
    if (!tokens.buyer()) {
      setCartCount(0);
      return;
    }
    try {
      const c = await api<Cart>('/cart');
      setCartCount(c.itemsCount);
    } catch {
      setCartCount(0);
    }
  }, []);

  const load = useCallback(async () => {
    // LMS hand-off: /az?tenant=<token> stores the token and removes it from the address bar.
    const url = new URL(window.location.href);
    const handed = url.searchParams.get('tenant');
    if (handed) {
      tokens.setTenant(handed);
      tokens.setBuyer(null);
      url.searchParams.delete('tenant');
      window.history.replaceState(null, '', url.toString());
    }
    if (!tokens.tenant() && !tokens.buyer()) {
      setTenant(false);
      setReady(true);
      return;
    }
    try {
      setTenant(await api<Tenant>('/tenant'));
    } catch {
      tokens.setTenant(null);
      tokens.setBuyer(null);
      setTenant(false);
      setReady(true);
      return;
    }
    if (tokens.buyer()) {
      try {
        setUser(await api<User>('/me'));
      } catch {
        setUser(null);
      }
    }
    await refreshCart();
    setReady(true);
  }, [refreshCart]);

  useEffect(() => {
    void load();
  }, [load]);

  const value = useMemo<LabState>(
    () => ({
      locale,
      t: (key, vars) => translate(locale, key, vars),
      money: (v) => formatMoney(v, locale),
      tenant,
      features: tenant ? tenant.features : null,
      user,
      cartCount,
      ready,
      createDevTenant: async () => {
        const r = await api<{ tenant: Tenant; tenantToken: string }>('/tenants/dev', { method: 'POST', body: { name: 'Dev sandbox (lab-web)' } });
        tokens.setTenant(r.tenantToken);
        tokens.setBuyer(null);
        setTenant(await api<Tenant>('/tenant').catch(() => r.tenant));
        setUser(null);
        setCartCount(0);
      },
      resetSandbox: async () => {
        await api('/reset', { method: 'POST' });
        tokens.setBuyer(null);
        setUser(null);
        setCartCount(0);
      },
      login: (token, u) => {
        tokens.setBuyer(token);
        setUser(u);
        void refreshCart();
      },
      logout: () => {
        tokens.setBuyer(null);
        setUser(null);
        setCartCount(0);
      },
      refreshCart,
    }),
    [locale, tenant, user, cartCount, ready, refreshCart],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useLab(): LabState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useLab outside LabProvider');
  return v;
}
