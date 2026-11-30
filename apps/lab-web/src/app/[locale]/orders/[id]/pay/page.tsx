'use client';

import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { CreditCard } from 'lucide-react';
import { api, type Order } from '@/lib/api';
import { useLab } from '@/lib/lab-context';
import { ErrorNote } from '@/components/ErrorNote';
import { RequireBuyer } from '@/components/RequireBuyer';

/** ORD-15: the test payment gateway page — card number, expiry, CVV. */
function PayInner() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { t, locale, money } = useLab();
  const [order, setOrder] = useState<Order | null>(null);
  const [card, setCard] = useState({ cardNumber: '', expiry: '', cvv: '' });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Order>(`/orders/${encodeURIComponent(id)}?lang=${locale}`).then(setOrder).catch(setError);
  }, [id, locale]);

  if (!order) return error ? <ErrorNote error={error} /> : <p className="py-16 text-center text-gray-500">{t('common.loading')}</p>;

  return (
    <form
      className="card mx-auto max-w-md space-y-4 p-6"
      data-testid="pay-page"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          const paid = await api<Order>(`/orders/${order.id}/pay?lang=${locale}`, { method: 'POST', body: card });
          router.push(`/${locale}/orders/${paid.number}?placed=1`);
        } catch (err) {
          setError(err);
          api<Order>(`/orders/${order.id}?lang=${locale}`).then(setOrder).catch(() => undefined);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h1 className="flex items-center gap-2 text-xl font-bold">
        <CreditCard className="h-5 w-5" /> {t('pay.title')} · {order.number}
      </h1>
      <p className="text-2xl font-black" data-testid="pay-amount">
        {money(order.total)}
      </p>
      {order.payUntil ? (
        <p className="text-xs text-gray-500" data-testid="pay-until">
          {t('pay.until', { time: order.payUntil.slice(11, 16) })}
        </p>
      ) : null}
      <input className="input" inputMode="numeric" autoComplete="off" placeholder={t('checkout.cardNumber')} value={card.cardNumber} onChange={(e) => setCard({ ...card, cardNumber: e.target.value })} data-testid="pay-card-number" aria-label={t('checkout.cardNumber')} />
      <div className="grid grid-cols-2 gap-3">
        <input className="input" placeholder={t('checkout.expiry')} value={card.expiry} onChange={(e) => setCard({ ...card, expiry: e.target.value })} data-testid="pay-card-expiry" aria-label={t('checkout.expiry')} />
        <input className="input" inputMode="numeric" autoComplete="off" placeholder={t('checkout.cvv')} value={card.cvv} onChange={(e) => setCard({ ...card, cvv: e.target.value })} data-testid="pay-card-cvv" aria-label={t('checkout.cvv')} />
      </div>
      <p className="text-xs text-gray-500">{t('checkout.testCards')}</p>
      <button type="submit" className="btn-primary w-full py-3" disabled={busy || !order.canPay} data-testid="pay-submit">
        {busy ? t('common.loading') : t('pay.submit')}
      </button>
      <ErrorNote error={error} testId="pay-error" />
    </form>
  );
}

export default function PayPage() {
  return (
    <RequireBuyer>
      <PayInner />
    </RequireBuyer>
  );
}
