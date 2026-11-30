'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { api, LabApiError, type Cart, type CheckoutPreview, type DeliveryQuote, type District, type Order, type Slot } from '@/lib/api';
import { useLab } from '@/lib/lab-context';
import { ErrorNote } from '@/components/ErrorNote';
import { RequireBuyer } from '@/components/RequireBuyer';

/** DLV-6: two steps — «Доставка» (method, address, slot, recipient) → «Оплата»; the «Итого» block is visible on both. */
function CheckoutInner() {
  const { t, locale, money, refreshCart, user } = useLab();
  const router = useRouter();
  const [cart, setCart] = useState<Cart | null>(null);
  const [districts, setDistricts] = useState<District[]>([]);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [quote, setQuote] = useState<DeliveryQuote | null>(null);
  const [method, setMethod] = useState<'courier' | 'pickup'>('courier');
  const [districtId, setDistrictId] = useState('');
  const [street, setStreet] = useState('');
  const [house, setHouse] = useState('');
  const [apartment, setApartment] = useState('');
  const [comment, setComment] = useState('');
  const [slot, setSlot] = useState('');
  const [recipient, setRecipient] = useState({ name: user?.name ?? '', phone: user?.phone ?? '' });
  const [step, setStep] = useState<1 | 2>(1);
  const [preview, setPreview] = useState<CheckoutPreview | null>(null);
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
    if (!districtId || method !== 'courier') {
      setQuote(null);
      setSlots([]);
      return;
    }
    const code = districts.find((d) => d.id === districtId)?.code ?? districtId;
    api<DeliveryQuote>('/delivery/quote', { method: 'POST', body: { districtId } }).then(setQuote).catch(setError);
    api<Slot[]>(`/delivery/slots?district=${encodeURIComponent(code)}`)
      .then((s) => {
        setSlots(s);
        setSlot('');
      })
      .catch(setError);
  }, [districtId, districts, method]);

  const byDate = useMemo(() => {
    const m = new Map<string, Slot[]>();
    for (const s of slots) m.set(s.date, [...(m.get(s.date) ?? []), s]);
    return [...m.entries()];
  }, [slots]);

  if (!cart) return error ? <ErrorNote error={error} /> : <p className="py-16 text-center text-gray-500">{t('common.loading')}</p>;

  const [date, window] = slot ? slot.split('|') : ['', ''];
  const body = {
    deliveryMethod: method,
    ...(method === 'courier'
      ? { districtId, street, ...(house ? { house } : {}), ...(apartment ? { apartment } : {}), slot: slot ? { date, window } : null }
      : {}),
    ...(comment ? { comment } : {}),
    recipient,
    // What the storefront shows; the server takes prices from the catalog (ORD-11).
    items: cart.items.filter((i) => !i.outOfStock).map((i) => ({ productId: i.productId, quantity: i.quantity, unitPrice: i.unitPrice })),
  };
  const fieldErr = error instanceof LabApiError ? error.field : undefined;
  const delivery = preview ? preview.deliveryFee : method === 'pickup' ? '0.00' : quote?.fee ?? null;
  const total = preview ? preview.total : (Number(cart.total) + Number(delivery ?? 0)).toFixed(2);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]" data-testid="checkout-page" data-step={step}>
      <div className="space-y-6">
        <h1 className="text-2xl font-bold">{t('checkout.title')}</h1>
        <ol className="flex gap-4 text-sm font-semibold" data-testid="checkout-steps">
          <li className={step === 1 ? 'text-brand-600' : 'text-gray-400'}>{t('checkout.stepDelivery')}</li>
          <li className={step === 2 ? 'text-brand-600' : 'text-gray-400'}>{t('checkout.stepPayment')}</li>
        </ol>

        {step === 1 ? (
          <>
            <fieldset className="card space-y-3 p-4" data-testid="checkout-method">
              <legend className="px-1 font-bold">{t('checkout.method')}</legend>
              {(['courier', 'pickup'] as const).map((m) => (
                <label key={m} className="flex items-center gap-2 text-sm">
                  <input type="radio" name="method" checked={method === m} onChange={() => setMethod(m)} data-testid={`checkout-method-${m}`} className="accent-brand-500" />
                  {t(m === 'courier' ? 'checkout.courier' : 'checkout.pickup')}
                  {m === 'pickup' ? <span className="text-xs text-gray-500">— {t('checkout.pickupPoint')}</span> : null}
                </label>
              ))}
            </fieldset>

            {method === 'courier' ? (
              <fieldset className="card space-y-3 p-4">
                <legend className="px-1 font-bold">{t('checkout.address')}</legend>
                <div>
                  <label className="label" htmlFor="district">
                    {t('checkout.district')} *
                  </label>
                  <select id="district" className="input" value={districtId} onChange={(e) => setDistrictId(e.target.value)} data-testid="checkout-district">
                    <option value="">{t('checkout.chooseDistrict')}</option>
                    {districts.map((d) => (
                      <option key={d.id} value={d.id} data-code={d.code}>
                        {d.name} · {t('checkout.zone')} {d.zone}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid gap-3 sm:grid-cols-[1fr_90px_90px]">
                  <div>
                    <label className="label" htmlFor="street">
                      {t('checkout.street')} *
                    </label>
                    <input id="street" className={`input ${fieldErr === 'street' ? 'border-red-400' : ''}`} value={street} onChange={(e) => setStreet(e.target.value)} data-testid="checkout-street" placeholder="Nizami küç." />
                  </div>
                  <div>
                    <label className="label" htmlFor="house">
                      {t('checkout.house')} *
                    </label>
                    <input id="house" className="input" value={house} onChange={(e) => setHouse(e.target.value)} data-testid="checkout-house" />
                  </div>
                  <div>
                    <label className="label" htmlFor="apt">
                      {t('checkout.apartment')}
                    </label>
                    <input id="apt" className="input" value={apartment} onChange={(e) => setApartment(e.target.value)} data-testid="checkout-apartment" />
                  </div>
                </div>
                {quote && !quote.deliverable ? (
                  <p className="text-sm text-red-600" data-testid="checkout-overweight">
                    {t('checkout.notDeliverable')}
                  </p>
                ) : null}
              </fieldset>
            ) : null}

            {method === 'courier' ? (
              <fieldset className="card space-y-3 p-4" data-testid="checkout-slots">
                <legend className="px-1 font-bold">{t('checkout.slot')} *</legend>
                {byDate.map(([d, list]) => (
                  <div key={d}>
                    <p className="mb-1 text-xs font-semibold text-gray-500">{d.split('-').reverse().join('.')}</p>
                    <div className="flex flex-wrap gap-2">
                      {list.map((s) => {
                        const v = `${s.date}|${s.window}`;
                        return (
                          <label
                            key={v}
                            className={`cursor-pointer rounded-xl border px-3 py-1.5 text-sm ${slot === v ? 'border-brand-500 bg-brand-50 font-semibold' : 'border-gray-200'} ${s.available ? '' : 'cursor-not-allowed bg-gray-100 text-gray-400'}`}
                          >
                            <input type="radio" name="slot" className="sr-only" value={v} checked={slot === v} disabled={!s.available} onChange={() => setSlot(v)} data-testid="checkout-slot" />
                            {s.window.replace('-', '–')}
                            {s.full ? (
                              <span className="ml-1 text-[10px] font-semibold uppercase" data-testid="checkout-slot-full">
                                {t('checkout.slotFull')}
                              </span>
                            ) : null}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </fieldset>
            ) : null}

            <fieldset className="card space-y-3 p-4" data-testid="checkout-recipient">
              <legend className="px-1 font-bold">{t('checkout.recipient')}</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="label" htmlFor="rname">
                    {t('checkout.recipientName')} *
                  </label>
                  <input id="rname" className="input" value={recipient.name} onChange={(e) => setRecipient({ ...recipient, name: e.target.value })} data-testid="checkout-recipient-name" />
                </div>
                <div>
                  <label className="label" htmlFor="rphone">
                    {t('checkout.recipientPhone')} *
                  </label>
                  <input
                    id="rphone"
                    type="tel"
                    className={`input ${fieldErr === 'recipient.phone' ? 'border-red-400 ring-2 ring-red-100' : ''}`}
                    value={recipient.phone}
                    onChange={(e) => setRecipient({ ...recipient, phone: e.target.value })}
                    data-testid="checkout-recipient-phone"
                  />
                </div>
              </div>
              <div>
                <label className="label" htmlFor="comment">
                  {t('checkout.comment')}
                </label>
                <input id="comment" className="input" value={comment} onChange={(e) => setComment(e.target.value)} data-testid="checkout-comment" />
              </div>
            </fieldset>
          </>
        ) : (
          <div className="card space-y-2 p-4 text-sm" data-testid="checkout-review">
            <p>
              <b>{t('order.method')}:</b> {t(method === 'courier' ? 'checkout.courier' : 'checkout.pickup')}
              {method === 'courier' ? ` — ${districts.find((d) => d.id === districtId)?.name}, ${street} ${house} · ${date} ${window}` : ` — ${t('checkout.pickupPoint')}`}
            </p>
            <p>
              <b>{t('order.recipient')}:</b> {preview?.recipient.name}, {preview?.recipient.phone}
            </p>
            <ul className="text-gray-600">
              {cart.items.filter((i) => !i.outOfStock).map((i) => (
                <li key={i.productId}>
                  {i.name} — {i.quantity} × {money(i.unitPrice)}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <aside className="card h-fit space-y-3 p-4" data-testid="checkout-summary">
        <dl className="space-y-2 text-sm">
          <div className="flex justify-between">
            <dt>{t('cart.subtotal')}</dt>
            <dd data-testid="checkout-subtotal">{money(preview?.subtotal ?? cart.subtotal)}</dd>
          </div>
          <div className="flex justify-between text-sea-700">
            <dt>{t('cart.promoDiscount')}</dt>
            <dd data-testid="checkout-discount">−{money(preview?.discount ?? cart.discount)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>{t('checkout.delivery')}</dt>
            <dd data-testid="checkout-delivery">{delivery === null ? t('cart.deliveryAtCheckout') : money(delivery)}</dd>
          </div>
          <div className="flex justify-between border-t border-dashed pt-2 text-lg font-extrabold">
            <dt>{t('cart.total')}</dt>
            <dd data-testid="checkout-total">{money(total)}</dd>
          </div>
        </dl>
        {step === 1 ? (
          <button
            type="button"
            className="btn-primary w-full py-3"
            disabled={busy}
            data-testid="checkout-next"
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                setPreview(await api<CheckoutPreview>(`/orders/preview?lang=${locale}`, { method: 'POST', body }));
                setStep(2);
              } catch (err) {
                setError(err);
              } finally {
                setBusy(false);
              }
            }}
          >
            {t('checkout.next')}
          </button>
        ) : (
          <>
            <button
              type="button"
              className="btn-primary w-full py-3"
              disabled={busy}
              data-testid="checkout-create"
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  const order = await api<Order>(`/orders?lang=${locale}`, { method: 'POST', body });
                  await refreshCart();
                  router.push(`/${locale}/orders/${order.number}/pay`);
                } catch (err) {
                  setError(err);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? t('common.loading') : t('checkout.create')}
            </button>
            <button type="button" className="btn-ghost w-full" onClick={() => setStep(1)} data-testid="checkout-back">
              {t('checkout.back')}
            </button>
          </>
        )}
        <ErrorNote error={error} testId="checkout-error" />
      </aside>
    </div>
  );
}

export default function CheckoutPage() {
  return (
    <RequireBuyer>
      <CheckoutInner />
    </RequireBuyer>
  );
}
