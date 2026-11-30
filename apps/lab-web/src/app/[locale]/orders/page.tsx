'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, type OrderSummary, type Page } from '@/lib/api';
import { useLab } from '@/lib/lab-context';
import { ErrorNote } from '@/components/ErrorNote';
import { RequireBuyer, StatusPill } from '@/components/RequireBuyer';
import { bakuDateTime } from '@/lib/format';

function OrdersInner() {
  const { t, locale, money } = useLab();
  const [data, setData] = useState<Page<OrderSummary> | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    api<Page<OrderSummary>>('/orders?limit=10').then(setData).catch(setError);
  }, []);

  if (!data) return error ? <ErrorNote error={error} /> : <p className="py-16 text-center text-gray-500">{t('common.loading')}</p>;

  return (
    <div className="space-y-4" data-testid="orders-page">
      <h1 className="text-2xl font-bold">{t('orders.title')}</h1>
      {data.items.length === 0 ? (
        <div className="card p-10 text-center text-gray-500" data-testid="orders-empty">
          {t('orders.empty')}
        </div>
      ) : (
        <ul className="space-y-2" data-testid="orders-list">
          {data.items.map((o) => (
            <li key={o.id}>
              <Link href={`/${locale}/orders/${o.number}`} className="card flex flex-wrap items-center gap-3 p-4 hover:border-brand-300" data-testid="order-row" data-number={o.number}>
                <span className="font-bold">
                  {t('order.number')}
                  {o.number}
                </span>
                <StatusPill status={o.status} />
                <span className="text-sm text-gray-500" data-testid="order-row-date">{bakuDateTime(o.createdAt)}</span>
                <span className="ml-auto font-bold" data-testid="order-row-total">
                  {money(o.total)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function OrdersPage() {
  return (
    <RequireBuyer>
      <OrdersInner />
    </RequireBuyer>
  );
}
