'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { api, type Cart, type DeliveryQuote, type District, type Order, type Slot } from '@/lib/api';
import { useLab } from '@/lib/lab-context';
import { ErrorNote } from '@/components/ErrorNote';
import { RequireBuyer } from '@/components/RequireBuyer';

function CheckoutInner() {
  const { t, locale, money, refreshCart } = useLab();
  const router = useRouter();
  const [cart, setCart] = useState<Cart | null>(null);
  const [districts, setDistricts] = useState<District[]>([]);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [quote, setQuote] = useState<DeliveryQuote | null>(null);
  const [districtId, setDistrictId] = useState('');
  const [street, setStreet] = useState('');
  const [apartment, setApartment] = useState('');
  const [comment, setComment] = useState('');
  const [slot, setSlot] = useState('');
  const [card, setCard] = useState({ number: '', expiry: '', cvv: '' });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([api<Cart>(`/cart?lang=${locale}`), api<District[]>(`/delivery/districts?lang=${locale}`)])
      .then(([c, d]) => {
        setCart(c);
        setDistricts(d);
      })
      .catch(setError);
  }, [locale]);

  // Slots depend on the zone of the district (capacity 20 per zone and slot, DLV-11).
  useEffect(() => {
    if (!districtId) {
      setQuote(null);
      setSlots([]);
      return;
    }
    const code = districts.find((d) => d.id === districtId)?.code ?? districtId;
    api<DeliveryQuote>('/delivery/quote', { method: 'POST', body: { districtId } }).then(setQuote).catch(setError);
    api<Slot[]>(`/delivery/slots?district=${encodeURIComponent(code)}`)
      .then((s) => {
        setSlots(s);
        const first = s.find((x) => x.available);
        setSlot(first ? `${first.date}|${first.window}` : '');
      })
      .catch(setError);
  }, [districtId, districts]);

  const byDate = useMemo(() => {
    const m = new Map<string, Slot[]>();
    for (const s of slots) m.set(s.date, [...(m.get(s.date) ?? []), s]);
    return [...m.entries()];
  }, [slots]);

  if (!cart) return error ? <ErrorNote error={error} /> : <p className="py-16 text-center text-gray-500">{t('common.loading')}</p>;

  const total = Number(cart.total) + Number(quote?.fee ?? 0);

  return (
    <form
      className="grid gap-6 lg:grid-cols-[1fr_340px]"
      data-testid="checkout-page"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const [date, window] = slot.split('|');
        try {
          const order = await api<Order>(`/orders?lang=${locale}`, {
            method: 'POST',
            body: {
              districtId,
              street,
              ...(apartment ? { apartment } : {}),
              ...(comment ? { comment } : {}),
              slot: { date, window },
              paymentMethod: 'card',
              card,
            },
          });
          await refreshCart();
          router.push(`/${locale}/orders/${order.number}?placed=1`);
        } catch (err) {
          setError(err);
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="space-y-6">
        <h1 className="text-2xl font-bold">{t('checkout.title')}</h1>

        <fieldset className="card space-y-3 p-4">
          <legend className="px-1 font-bold">{t('checkout.address')}</legend>
          <div>
            <label className="label" htmlFor="district">
              {t('checkout.district')}
            </label>
            <select id="district" className="input" value={districtId} onChange={(e) => setDistrictId(e.target.value)} data-testid="checkout-district" required>
              <option value="">{t('checkout.chooseDistrict')}</option>
              {districts.map((d) => (
                <option key={d.id} value={d.id} data-code={d.code}>
                  {d.name} · {t('checkout.zone')} {d.zone}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-3 sm:grid-cols-[1fr_120px]">
            <div>
              <label className="label" htmlFor="street">
                {t('checkout.street')}
              </label>
              <input id="street" className="input" value={street} onChange={(e) => setStreet(e.target.value)} data-testid="checkout-street" placeholder="Nizami küç. 10" />
            </div>
            <div>
              <label className="label" htmlFor="apt">
                {t('checkout.apartment')}
              </label>
              <input id="apt" className="input" value={apartment} onChange={(e) => setApartment(e.target.value)} data-testid="checkout-apartment" />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="comment">
              {t('checkout.comment')}
            </label>
            <input id="comment" className="input" value={comment} onChange={(e) => setComment(e.target.value)} data-testid="checkout-comment" />
          </div>
        </fieldset>

        <fieldset className="card space-y-3 p-4" data-testid="checkout-slots">
          <legend className="px-1 font-bold">{t('checkout.slot')}</legend>
          {byDate.map(([date, list]) => (
            <div key={date}>
              <p className="mb-1 text-xs font-semibold text-gray-500">{date}</p>
              <div className="flex flex-wrap gap-2">
                {list.map((s) => {
                  const v = `${s.date}|${s.window}`;
                  return (
                    <label
                      key={v}
                      className={`cursor-pointer rounded-xl border px-3 py-1.5 text-sm ${slot === v ? 'border-brand-500 bg-brand-50 font-semibold' : 'border-gray-200'} ${s.available ? '' : 'cursor-not-allowed opacity-40'}`}
                    >
                      <input type="radio" name="slot" className="sr-only" value={v} checked={slot === v} disabled={!s.available} onChange={() => setSlot(v)} data-testid="checkout-slot" />
                      {s.window}
                      {s.full ? <span className="ml-1 text-[10px] font-semibold uppercase" data-testid="checkout-slot-full">{t('checkout.slotFull')}</span> : null}
                    </label>
                  );
                })}
              </div>
            </div>
          ))}
        </fieldset>

        <fieldset className="card space-y-3 p-4">
          <legend className="px-1 font-bold">{t('checkout.payment')}</legend>
          <p className="text-sm text-gray-600" data-testid="checkout-pay-card">{t('checkout.card')}</p>
          <div className="grid gap-3 sm:grid-cols-[1fr_100px_80px]">
              <input className="input" inputMode="numeric" autoComplete="off" placeholder={t('checkout.cardNumber')} value={card.number} onChange={(e) => setCard({ ...card, number: e.target.value })} data-testid="checkout-card-number" aria-label={t('checkout.cardNumber')} />
              <input className="input" placeholder={t('checkout.expiry')} value={card.expiry} onChange={(e) => setCard({ ...card, expiry: e.target.value })} data-testid="checkout-card-expiry" aria-label={t('checkout.expiry')} />
              <input className="input" inputMode="numeric" autoComplete="off" placeholder={t('checkout.cvv')} value={card.cvv} onChange={(e) => setCard({ ...card, cvv: e.target.value })} data-testid="checkout-card-cvv" aria-label={t('checkout.cvv')} />
              <p className="text-xs text-gray-500 sm:col-span-3">{t('checkout.testCards')}</p>
          </div>
        </fieldset>
      </div>

      <aside className="card h-fit space-y-3 p-4" data-testid="checkout-summary">
        <dl className="space-y-2 text-sm">
          <div className="flex justify-between">
            <dt>{t('cart.subtotal')}</dt>
            <dd data-testid="checkout-subtotal">{money(cart.subtotal)}</dd>
          </div>
          <div className="flex justify-between text-sea-700">
            <dt>{t('cart.discount')}</dt>
            <dd data-testid="checkout-discount">−{money(cart.discount)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>{t('checkout.delivery')}</dt>
            <dd data-testid="checkout-delivery">{quote ? (quote.isFree ? t('checkout.free') : money(quote.fee)) : '—'}</dd>
          </div>
          <div className="flex justify-between border-t border-dashed pt-2 text-lg font-extrabold">
            <dt>{t('cart.total')}</dt>
            <dd data-testid="checkout-total">{money(total)}</dd>
          </div>
        </dl>
        {quote && !quote.deliverable ? <p className="text-sm text-red-600" data-testid="checkout-overweight">{t('checkout.notDeliverable')}</p> : null}
        <button type="submit" className="btn-primary w-full py-3" disabled={busy || !districtId || !slot} data-testid="checkout-submit">
          {busy ? t('common.loading') : t('checkout.place')}
        </button>
        <ErrorNote error={error} testId="checkout-error" />
      </aside>
    </form>
  );
}

export default function CheckoutPage() {
  return (
    <RequireBuyer>
      <CheckoutInner />
    </RequireBuyer>
  );
}
