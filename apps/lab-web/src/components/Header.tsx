'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';
import { LogOut, Package, Search, ShoppingCart, User as UserIcon } from 'lucide-react';
import { LOCALES } from '@/i18n/dict';
import { useLab } from '@/lib/lab-context';

export function Header() {
  const { t, locale, tenant, user, cartCount, logout } = useLab();
  const router = useRouter();
  const pathname = usePathname();
  const [q, setQ] = useState('');

  const switchLocale = (l: string) => {
    const parts = pathname.split('/');
    parts[1] = l;
    const qs = typeof window !== 'undefined' ? window.location.search : '';
    router.push(parts.join('/') + qs);
  };

  const env = tenant ? tenant.effectiveEnvironment : (process.env.NEXT_PUBLIC_LAB_ENVIRONMENT ?? 'stage');

  return (
    <header className="sticky top-0 z-30 border-b border-orange-100 bg-white/95 backdrop-blur" data-testid="header">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3">
        <Link href={`/${locale}`} className="flex items-center gap-2" data-testid="header-logo">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand-500 text-lg font-black text-white">F</span>
          <span className="leading-tight">
            <span className="block text-lg font-extrabold tracking-tight">
              Future<span className="text-brand-500">Mart</span>
            </span>
            <span className="hidden text-[11px] text-gray-500 sm:block">{t('brand.tagline')}</span>
          </span>
        </Link>

        <div className="flex items-center gap-1.5" data-testid="env-badges">
          <span
            data-testid="env-badge"
            data-env={env}
            className={`rounded-full px-2 py-0.5 text-[11px] font-bold uppercase ${env === 'prod' ? 'bg-sea-600 text-white' : 'bg-amber-400 text-amber-950'}`}
          >
            {env}
          </span>
          {tenant ? (
            <span data-testid="release-badge" className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-700">
              {t('badge.release')} {tenant.release}
            </span>
          ) : null}
          {tenant && tenant.kind === 'team' ? (
            <span data-testid="team-badge" title={tenant.name} className="max-w-40 truncate rounded-full bg-sea-600/10 px-2 py-0.5 text-[11px] font-semibold text-sea-600">
              {t('badge.team')}: {tenant.name.replace(/^Команда:\s*/, '')}
            </span>
          ) : null}
        </div>

        <form
          className="order-last flex w-full items-center gap-2 sm:order-none sm:w-auto sm:flex-1"
          role="search"
          data-testid="search-form"
          onSubmit={(e) => {
            e.preventDefault();
            // CAT-10: the length rule (2–100 after trimming) is checked by the server — the raw text is sent.
            router.push(`/${locale}/catalog?q=${encodeURIComponent(q)}`);
          }}
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              className="input pl-9"
              placeholder={t('search.placeholder')}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              data-testid="search-input"
              aria-label={t('search.button')}
            />
          </div>
          <button type="submit" className="btn-primary" data-testid="search-submit">
            {t('search.button')}
          </button>
        </form>

        <nav className="ml-auto flex items-center gap-1 text-sm">
          <Link href={`/${locale}/catalog`} className="rounded-lg px-2 py-1.5 font-medium hover:bg-brand-50" data-testid="nav-catalog">
            {t('nav.catalog')}
          </Link>
          {user?.role === 'seller_admin' ? (
            <Link href={`/${locale}/admin`} className="rounded-lg px-2 py-1.5 font-medium hover:bg-brand-50" data-testid="nav-admin">
              {t('nav.admin')}
            </Link>
          ) : null}
          {user?.role === 'support' ? (
            <Link href={`/${locale}/support`} className="rounded-lg px-2 py-1.5 font-medium hover:bg-brand-50" data-testid="nav-support">
              {t('nav.support')}
            </Link>
          ) : null}
          <Link href={`/${locale}/logs`} className="hidden rounded-lg px-2 py-1.5 font-medium hover:bg-brand-50 md:inline" data-testid="nav-logs">
            {t('nav.logs')}
          </Link>
          <Link href={`/${locale}/sql`} className="hidden rounded-lg px-2 py-1.5 font-medium hover:bg-brand-50 md:inline" data-testid="nav-sql">
            {t('nav.sql')}
          </Link>
          {user ? (
            <Link href={`/${locale}/orders`} className="flex items-center gap-1 rounded-lg px-2 py-1.5 font-medium hover:bg-brand-50" data-testid="nav-orders">
              <Package className="h-4 w-4" />
              <span className="hidden md:inline">{t('nav.orders')}</span>
            </Link>
          ) : null}
          <Link href={`/${locale}/cart`} className="relative flex items-center gap-1 rounded-lg px-2 py-1.5 font-medium hover:bg-brand-50" data-testid="nav-cart">
            <ShoppingCart className="h-5 w-5" />
            <span className="hidden md:inline">{t('nav.cart')}</span>
            {cartCount > 0 ? (
              <span data-testid="cart-count" className="absolute -top-1 -right-1 min-w-5 rounded-full bg-brand-500 px-1 text-center text-[11px] font-bold text-white">
                {cartCount}
              </span>
            ) : null}
          </Link>
          {user ? (
            <>
              <Link href={`/${locale}/profile`} className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-gray-600 hover:bg-brand-50" data-testid="nav-user" title={t('nav.profile')}>
                <UserIcon className="h-4 w-4" />
                <span className="hidden lg:inline">{user.name}</span>
              </Link>
              <button type="button" onClick={logout} className="rounded-lg p-1.5 hover:bg-brand-50" title={t('nav.logout')} data-testid="nav-logout">
                <LogOut className="h-4 w-4" />
              </button>
            </>
          ) : (
            <Link href={`/${locale}/login`} className="rounded-lg px-2 py-1.5 font-semibold text-brand-600 hover:bg-brand-50" data-testid="nav-login">
              {t('nav.login')}
            </Link>
          )}
          <select
            aria-label="Language"
            className="ml-1 rounded-lg border border-gray-200 bg-white px-1.5 py-1 text-xs font-semibold uppercase"
            value={locale}
            onChange={(e) => switchLocale(e.target.value)}
            data-testid="lang-switch"
          >
            {LOCALES.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </nav>
      </div>
    </header>
  );
}
