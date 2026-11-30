'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, type Order, type OrderSummary, type Page } from '@/lib/api';
import { useLab } from '@/lib/lab-context';
import { bakuDateTime } from '@/lib/format';
import { ErrorNote } from '@/components/ErrorNote';
import { RequireBuyer, StatusPill } from '@/components/RequireBuyer';

/** Support (SRS §3): find a buyer's orders, cancel in assembling, refund after delivery (ORD-6). */
function SupportInner() {
  const { t, locale, money, user } = useLab();
  const [buyer, setBuyer] = useState('');
  const [orders, setOrders] = useState<Page<OrderSummary & { deliveredAt?: string | null }> | null>(null);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback((q: string) => {
    api<Page<OrderSummary & { deliveredAt?: string | null }>>(`/support/orders?limit=50${q ? `&buyer=${encodeURIComponent(q)}` : ''}`).then(setOrders).catch(setError);
  }, []);
  useEffect(() => {
    if (user?.role === 'support') load('');
  }, [load, user]);

  if (user?.role !== 'support') return <p className="card p-6 text-center text-gray-600" data-testid="staff-only">{t('admin.staffOnly')}</p>;

  const act = async (id: string, path: 'refund' | 'cancel') => {
    setError(null);
    try {
      await api<Order>(`/support/orders/${id}/${path}?lang=${locale}`, { method: 'POST' });
      load(buyer);
    } catch (e) {
      setError(e);
    }
  };

  return (
    <div className="space-y-4" data-testid="support-page">
      <h1 className="text-2xl font-bold">{t('support.title')}</h1>
      <form
        className="flex max-w-md gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          load(buyer);
        }}
      >
        <input className="input" placeholder={t('support.search')} aria-label={t('support.search')} value={buyer} onChange={(e) => setBuyer(e.target.value)} data-testid="support-search" />
        <button type="submit" className="btn-primary" data-testid="support-find">
          {t('support.find')}
        </button>
      </form>
      <ErrorNote error={error} testId="support-error" />
      <ul className="space-y-2" data-testid="support-orders">
        {orders?.items.map((o) => (
          <li key={o.id} className="card flex flex-wrap items-center gap-3 p-3 text-sm" data-testid="support-order" data-number={o.number}>
            <b>{o.number}</b>
            <StatusPill status={o.status} />
            <span className="text-gray-500">{o.buyer?.name}</span>
            <span className="text-gray-400">{bakuDateTime(o.createdAt)}</span>
            {o.deliveredAt ? <span className="text-gray-400">✓ {bakuDateTime(o.deliveredAt)}</span> : null}
            <span className="font-semibold">{money(o.total)}</span>
            <span className="ml-auto flex gap-2">
              {o.status === 'delivered' ? (
                <button type="button" className="btn-ghost px-2 py-1 text-xs" onClick={() => act(o.id, 'refund')} data-testid="support-refund">
                  {t('support.refund')}
                </button>
              ) : null}
              {o.status === 'assembling' ? (
                <button type="button" className="btn-ghost px-2 py-1 text-xs text-red-600" onClick={() => act(o.id, 'cancel')} data-testid="support-cancel">
                  {t('support.cancel')}
                </button>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function SupportPage() {
  return (
    <RequireBuyer>
      <SupportInner />
    </RequireBuyer>
  );
}
