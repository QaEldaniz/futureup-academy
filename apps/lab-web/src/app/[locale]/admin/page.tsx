'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, type Order, type OrderSummary, type Page } from '@/lib/api';
import { useLab } from '@/lib/lab-context';
import type { DictKey } from '@/i18n/dict';
import { bakuDateTime } from '@/lib/format';
import { ErrorNote } from '@/components/ErrorNote';
import { RequireBuyer, StatusPill } from '@/components/RequireBuyer';

/** Table 10.3 — the buttons the seller-admin interface offers (the API checks the same rule, ORD-3). */
const NEXT: Record<string, string[]> = {
  paid: ['assembling', 'cancelled'],
  assembling: ['delivering', 'cancelled'],
  delivering: ['delivered'],
};

function AdminInner() {
  const { t, locale, money, user } = useLab();
  const [orders, setOrders] = useState<Page<OrderSummary> | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [price, setPrice] = useState({ sku: 'FM-1013', price: '', oldPrice: '' });
  const [priceResult, setPriceResult] = useState<string | null>(null);
  const [priceError, setPriceError] = useState<unknown>(null);

  const load = useCallback(() => {
    api<Page<OrderSummary>>('/admin/orders?limit=50').then(setOrders).catch(setError);
  }, []);
  useEffect(() => {
    if (user?.role === 'seller_admin') load();
  }, [load, user]);

  if (user?.role !== 'seller_admin') return <p className="card p-6 text-center text-gray-600" data-testid="staff-only">{t('admin.staffOnly')}</p>;

  const move = async (id: string, status: string) => {
    setError(null);
    try {
      await api<Order>(`/admin/orders/${id}/status?lang=${locale}`, { method: 'PATCH', body: { status } });
      load();
    } catch (e) {
      setError(e);
    }
  };

  return (
    <div className="space-y-6" data-testid="admin-page">
      <h1 className="text-2xl font-bold">{t('admin.title')}</h1>
      <ErrorNote error={error} testId="admin-error" />
      <ul className="space-y-2" data-testid="admin-orders">
        {orders?.items.map((o) => (
          <li key={o.id} className="card flex flex-wrap items-center gap-3 p-3 text-sm" data-testid="admin-order" data-number={o.number}>
            <b>{o.number}</b>
            <StatusPill status={o.status} />
            <span className="text-gray-500">{o.buyer?.name}</span>
            <span className="text-gray-400">{bakuDateTime(o.createdAt)}</span>
            <span className="font-semibold">{money(o.total)}</span>
            <span className="ml-auto flex gap-2">
              {(NEXT[o.status] ?? []).map((s) => (
                <button key={s} type="button" className="btn-ghost px-2 py-1 text-xs" onClick={() => move(o.id, s)} data-testid={`admin-to-${s}`}>
                  → {t(`status.${s}` as DictKey)}
                </button>
              ))}
            </span>
          </li>
        ))}
      </ul>

      <form
        className="card max-w-md space-y-3 p-4"
        data-testid="admin-price-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setPriceError(null);
          setPriceResult(null);
          try {
            const body: Record<string, unknown> = {};
            if (price.price) body.price = price.price.replace(',', '.');
            body.oldPrice = price.oldPrice ? price.oldPrice.replace(',', '.') : null;
            const r = await api<{ sku: string; price: string; oldPrice: string | null }>(`/admin/products/${encodeURIComponent(price.sku)}`, { method: 'PATCH', body });
            setPriceResult(`${r.sku}: ${money(r.price)}${r.oldPrice ? ` (${money(r.oldPrice)})` : ''} — ${t('admin.saved')}`);
          } catch (err) {
            setPriceError(err);
          }
        }}
      >
        <h2 className="font-bold">{t('admin.prices')}</h2>
        <div className="grid grid-cols-3 gap-2">
          <input className="input" aria-label={t('admin.sku')} placeholder={t('admin.sku')} value={price.sku} onChange={(e) => setPrice({ ...price, sku: e.target.value })} data-testid="admin-price-sku" />
          <input className="input" aria-label={t('admin.price')} placeholder={t('admin.price')} value={price.price} onChange={(e) => setPrice({ ...price, price: e.target.value })} data-testid="admin-price-price" />
          <input className="input" aria-label={t('admin.oldPrice')} placeholder={t('admin.oldPrice')} value={price.oldPrice} onChange={(e) => setPrice({ ...price, oldPrice: e.target.value })} data-testid="admin-price-old" />
        </div>
        <button type="submit" className="btn-primary" data-testid="admin-price-save">
          {t('common.save')}
        </button>
        {priceResult ? <p className="text-sm text-sea-700" data-testid="admin-price-result">{priceResult}</p> : null}
        <ErrorNote error={priceError} testId="admin-price-error" />
        <Link href={`/${locale}/product/${price.sku}`} className="block text-xs text-brand-600 hover:underline">
          {price.sku}
        </Link>
      </form>
    </div>
  );
}

export default function AdminPage() {
  return (
    <RequireBuyer>
      <AdminInner />
    </RequireBuyer>
  );
}
