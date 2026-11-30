'use client';

import { useParams, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { api, type Order } from '@/lib/api';
import { useLab } from '@/lib/lab-context';
import { ErrorNote } from '@/components/ErrorNote';
import { RequireBuyer, StatusPill } from '@/components/RequireBuyer';

const FINAL = ['delivered', 'cancelled', 'refunded'];

function OrderInner() {
  const { id } = useParams<{ id: string }>();
  const placed = useSearchParams().get('placed') === '1';
  const { t, locale, money } = useLab();
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  useEffect(() => {
    api<Order>(`/orders/${encodeURIComponent(id)}?lang=${locale}`).then(setOrder).catch(setError);
  }, [id, locale]);

  if (!order) return error ? <ErrorNote error={error} /> : <p className="py-16 text-center text-gray-500">{t('common.loading')}</p>;

  const act = async (path: 'cancel' | 'advance') => {
    setActionError(null);
    try {
      setOrder(await api<Order>(`/orders/${order.id}/${path}?lang=${locale}`, { method: 'POST', body: path === 'cancel' ? {} : undefined }));
    } catch (e) {
      setActionError(e);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4" data-testid="order-page" data-number={order.number}>
      {placed ? (
        <div className="flex items-center gap-3 rounded-2xl bg-sea-600 p-4 text-white" data-testid="order-confirmation">
          <CheckCircle2 className="h-7 w-7 shrink-0" />
          <p className="font-semibold">{t('order.thanks')}</p>
        </div>
      ) : null}
      <div className="card space-y-4 p-5">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold" data-testid="order-number">
            {t('order.number')}
            {order.number}
          </h1>
          <StatusPill status={order.status} />
        </div>
        <p className="text-sm text-gray-600" data-testid="order-delivery">
          {t('order.slot')}: {order.district.name}, {order.street}
          {order.apartment ? `, ${order.apartment}` : ''} · {order.slot.date} {order.slot.window}
        </p>
        <table className="w-full text-sm" data-testid="order-items">
          <tbody>
            {order.items.map((i) => (
              <tr key={i.productId} className="border-b border-gray-100" data-testid="order-item" data-sku={i.sku}>
                <td className="py-2">{i.name}</td>
                <td className="py-2 text-right text-gray-500">
                  {i.quantity} × {money(i.unitPrice)}
                </td>
                <td className="py-2 text-right font-semibold">{money(i.lineTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <dl className="ml-auto max-w-xs space-y-1 text-sm">
          <div className="flex justify-between">
            <dt>{t('cart.subtotal')}</dt>
            <dd data-testid="order-subtotal">{money(order.subtotal)}</dd>
          </div>
          <div className="flex justify-between text-sea-700">
            <dt>
              {t('cart.discount')} {order.promoCode ? `(${order.promoCode})` : ''}
            </dt>
            <dd data-testid="order-discount">−{money(order.discount)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>{t('checkout.delivery')}</dt>
            <dd data-testid="order-delivery-fee">{money(order.deliveryFee)}</dd>
          </div>
          <div className="flex justify-between border-t pt-1 text-base font-extrabold">
            <dt>{t('cart.total')}</dt>
            <dd data-testid="order-total">{money(order.total)}</dd>
          </div>
        </dl>
        {order.payment ? (
          <p className="text-xs text-gray-500" data-testid="order-payment">
            {t('checkout.payment')}: {`${t('checkout.card')} •••• ${order.payment.cardLast4}`} — {order.payment.status}
          </p>
        ) : null}
      </div>

      <div className="card p-5">
        <h2 className="mb-2 font-bold">{t('order.history')}</h2>
        <ol className="space-y-1 text-sm" data-testid="order-history">
          {order.history.map((h, idx) => (
            <li key={idx} className="flex gap-2" data-testid="order-history-item">
              <span className="font-mono text-xs text-gray-400">{new Date(h.at).toLocaleTimeString(locale === 'en' ? 'en-GB' : locale)}</span>
              <span>
                {h.from ? `${t(`status.${h.from}` as Parameters<typeof t>[0])} → ` : ''}
                <b>{t(`status.${h.to}` as Parameters<typeof t>[0])}</b>
                {h.reason ? <span className="text-gray-500"> — {h.reason}</span> : null}
              </span>
            </li>
          ))}
        </ol>
      </div>

      {!FINAL.includes(order.status) ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-ghost text-red-600" onClick={() => act('cancel')} data-testid="order-cancel">
            {t('order.cancel')}
          </button>
          <button type="button" className="btn-ghost" onClick={() => act('advance')} data-testid="order-advance">
            {t('order.advance')}
          </button>
        </div>
      ) : null}
      <ErrorNote error={actionError} testId="order-error" />
    </div>
  );
}

export default function OrderPage() {
  return (
    <RequireBuyer>
      <Suspense>
        <OrderInner />
      </Suspense>
    </RequireBuyer>
  );
}
