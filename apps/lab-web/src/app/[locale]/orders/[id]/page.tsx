'use client';

import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { api, type Order } from '@/lib/api';
import { useLab } from '@/lib/lab-context';
import type { DictKey } from '@/i18n/dict';
import { bakuDateTime } from '@/lib/format';
import { ErrorNote } from '@/components/ErrorNote';
import { RequireBuyer, StatusPill } from '@/components/RequireBuyer';


const SIMULATE = ['paid', 'assembling', 'delivering'];

/** ORD-10: number, date, status, lines, totals, promo, delivery, address, slot, payment status, status history. */
function OrderInner() {
  const { id } = useParams<{ id: string }>();
  const placed = useSearchParams().get('placed') === '1';
  const { t, locale, money } = useLab();
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);

  useEffect(() => {
    api<Order>(`/orders/${encodeURIComponent(id)}?lang=${locale}`).then(setOrder).catch(setError);
  }, [id, locale]);

  if (!order) return error ? <ErrorNote error={error} /> : <p className="py-16 text-center text-gray-500">{t('common.loading')}</p>;

  const act = async (path: 'cancel' | 'advance') => {
    setActionError(null);
    setConfirmCancel(false);
    try {
      setOrder(await api<Order>(`/orders/${order.id}/${path}?lang=${locale}`, { method: 'POST', body: path === 'cancel' ? {} : undefined }));
    } catch (e) {
      setActionError(e);
    }
  };
  const status = (s: string) => t(`status.${s}` as DictKey);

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
          <span className="text-sm text-gray-500" data-testid="order-date">
            {bakuDateTime(order.createdAt)}
          </span>
        </div>
        <p className="text-sm text-gray-600" data-testid="order-delivery">
          {t('order.method')}: {t(order.deliveryMethod === 'pickup' ? 'checkout.pickup' : 'checkout.courier')}
          {order.deliveryMethod === 'pickup'
            ? ` — ${t('checkout.pickupPoint')}`
            : ` — ${order.district?.name ?? ''}, ${order.street ?? ''}${order.apartment ? `, ${order.apartment}` : ''} · ${order.slot ? `${order.slot.date.split('-').reverse().join('.')} ${order.slot.window.replace('-', '–')}` : ''}`}
        </p>
        {order.recipient ? (
          <p className="text-sm text-gray-600" data-testid="order-recipient">
            {t('order.recipient')}: {order.recipient.name}, {order.recipient.phone}
          </p>
        ) : null}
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
              {t('cart.promoDiscount')} {order.promoCode ? `(${order.promoCode})` : ''}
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
        <p className="text-sm" data-testid="order-payment">
          {t('order.paymentStatus')}:{' '}
          <b data-testid="order-payment-status" data-status={order.payment?.status ?? 'none'}>
            {order.payment ? t(`payment.${order.payment.status}` as DictKey) : '—'}
          </b>
          {order.payment?.cardLast4 ? <span className="text-gray-500"> · •••• {order.payment.cardLast4}</span> : null}
        </p>
        {order.refunds.map((r, idx) => (
          <p key={idx} className="text-sm text-purple-700" data-testid="order-refund">
            {t('order.refunded')}: {money(r.amount)} · {bakuDateTime(r.at)}
          </p>
        ))}
      </div>

      <div className="card p-5">
        <h2 className="mb-2 font-bold">{t('order.history')}</h2>
        <ol className="space-y-1 text-sm" data-testid="order-history">
          <li className="flex gap-2" data-testid="order-history-created">
            <span className="font-mono text-xs text-gray-400">{bakuDateTime(order.createdAt)}</span>
            <b>{status('created')}</b>
          </li>
          {order.history.map((h, idx) => (
            <li key={idx} className="flex gap-2" data-testid="order-history-item">
              <span className="font-mono text-xs text-gray-400">{bakuDateTime(h.at)}</span>
              <span>
                {h.from ? `${status(h.from)} → ` : ''}
                <b>{status(h.to)}</b>
              </span>
            </li>
          ))}
        </ol>
      </div>

      <div className="flex flex-wrap gap-2">
        {order.canPay ? (
          <Link href={`/${locale}/orders/${order.number}/pay`} className="btn-primary" data-testid="order-pay">
            {t('order.pay')}
          </Link>
        ) : null}
        {order.canCancel ? (
          confirmCancel ? (
            <span className="flex items-center gap-2 text-sm" data-testid="order-cancel-confirm">
              {t('order.cancelConfirm')}
              <button type="button" className="btn-ghost text-red-600" onClick={() => act('cancel')} data-testid="order-cancel-yes">
                {t('common.yes')}
              </button>
              <button type="button" className="btn-ghost" onClick={() => setConfirmCancel(false)} data-testid="order-cancel-no">
                {t('common.no')}
              </button>
            </span>
          ) : (
            <button type="button" className="btn-ghost text-red-600" onClick={() => setConfirmCancel(true)} data-testid="order-cancel">
              {t('order.cancel')}
            </button>
          )
        ) : null}
        {SIMULATE.includes(order.status) ? (
          <button type="button" className="btn-ghost" onClick={() => act('advance')} data-testid="order-advance">
            {t('order.advance')}
          </button>
        ) : null}
      </div>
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
