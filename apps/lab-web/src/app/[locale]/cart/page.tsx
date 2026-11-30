'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Minus, Plus, Trash2 } from 'lucide-react';
import { api, type Cart } from '@/lib/api';
import { useLab } from '@/lib/lab-context';
import { ErrorNote } from '@/components/ErrorNote';
import { RequireBuyer } from '@/components/RequireBuyer';

function CartInner() {
  const { t, locale, money, refreshCart } = useLab();
  const [cart, setCart] = useState<Cart | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [promoError, setPromoError] = useState<unknown>(null);

  const apply = useCallback(
    async (p: Promise<Cart>, setErr: (e: unknown) => void = setError) => {
      setErr(null);
      try {
        const c = await p;
        setCart(c);
        await refreshCart(c);
      } catch (e) {
        setErr(e);
      }
    },
    [refreshCart],
  );

  useEffect(() => {
    void apply(api<Cart>(`/cart?lang=${locale}`));
  }, [apply, locale]);

  if (!cart) return error ? <ErrorNote error={error} /> : <p className="py-16 text-center text-gray-500">{t('common.loading')}</p>;

  if (cart.items.length === 0) {
    return (
      <div className="card mx-auto max-w-md p-10 text-center" data-testid="cart-empty">
        <div className="mb-3 text-5xl">🛒</div>
        <p className="mb-4 font-semibold">{t('cart.empty')}</p>
        <Link href={`/${locale}/catalog`} className="btn-primary" data-testid="cart-to-catalog">
          {t('cart.toCatalog')}
        </Link>
      </div>
    );
  }

  const setQty = (productId: string, quantity: number) =>
    apply(api<Cart>(`/cart/items/${productId}?lang=${locale}`, { method: 'PATCH', body: { quantity } }));

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]" data-testid="cart-page">
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold">{t('cart.title')}</h1>
          <button type="button" className="text-sm text-gray-500 hover:text-red-600" onClick={() => apply(api<Cart>(`/cart?lang=${locale}`, { method: 'DELETE' }))} data-testid="cart-clear">
            {t('cart.clear')}
          </button>
        </div>
        <ul className="space-y-3" data-testid="cart-items">
          {cart.items.map((i) => (
            <li key={i.productId} className="card flex flex-wrap items-center gap-3 p-3" data-testid="cart-item" data-sku={i.sku}>
              <div className="min-w-0 flex-1">
                <Link href={`/${locale}/product/${i.sku}`} className="font-semibold hover:text-brand-700" data-testid="cart-item-name">
                  {i.name}
                </Link>
                <p className="text-xs text-gray-500">
                  {i.sku} · {money(i.unitPrice)}
                </p>
              </div>
              <div className="flex items-center gap-1">
                <button type="button" className="btn-ghost h-8 w-8 p-0" onClick={() => setQty(i.productId, i.quantity - 1)} disabled={i.quantity <= 1} data-testid="cart-item-dec" aria-label="−">
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="w-8 text-center font-semibold" data-testid="cart-item-qty">
                  {i.quantity}
                </span>
                <button type="button" className="btn-ghost h-8 w-8 p-0" onClick={() => setQty(i.productId, i.quantity + 1)} data-testid="cart-item-inc" aria-label="+">
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
              <span className="w-24 text-right font-bold" data-testid="cart-item-total">
                {money(i.lineTotal)}
              </span>
              <button
                type="button"
                className="rounded-lg p-2 text-gray-400 hover:bg-red-50 hover:text-red-600"
                onClick={() => apply(api<Cart>(`/cart/items/${i.productId}?lang=${locale}`, { method: 'DELETE' }))}
                data-testid="cart-item-remove"
                aria-label={t('cart.remove')}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
        <ErrorNote error={error} />
        {cart.warnings.map((w) => (
          <p key={w.code + w.message} className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800" data-testid="cart-warning" data-code={w.code}>
            {w.message}
          </p>
        ))}
      </section>

      <aside className="card h-fit space-y-4 p-4" data-testid="cart-summary">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void apply(api<Cart>(`/cart/promo?lang=${locale}`, { method: 'POST', body: { code } }), setPromoError);
          }}
        >
          <label className="label" htmlFor="promo">
            {t('cart.promo')}
          </label>
          {cart.promo ? (
            <div className="flex items-center justify-between rounded-xl bg-sea-50 px-3 py-2 text-sm">
              <span>
                <b data-testid="promo-applied">{cart.promo.code}</b> <span className="text-gray-600">{cart.promo.description}</span>
              </span>
              <button type="button" className="text-xs text-red-600 hover:underline" onClick={() => apply(api<Cart>(`/cart/promo?lang=${locale}`, { method: 'DELETE' }))} data-testid="promo-remove">
                {t('cart.removePromo')}
              </button>
            </div>
          ) : (
            <div className="flex gap-2">
              <input id="promo" className="input" placeholder={t('cart.promoPlaceholder')} value={code} onChange={(e) => setCode(e.target.value)} data-testid="promo-input" />
              <button type="submit" className="btn-secondary" disabled={!code.trim()} data-testid="promo-apply">
                {t('cart.apply')}
              </button>
            </div>
          )}
          <ErrorNote error={promoError} testId="promo-error" />
        </form>

        <dl className="space-y-2 text-sm">
          <div className="flex justify-between">
            <dt>
              {t('cart.subtotal')} ({cart.itemsCount})
            </dt>
            <dd data-testid="cart-subtotal">{money(cart.subtotal)}</dd>
          </div>
          <div className="flex justify-between text-sea-700">
            <dt>{t('cart.discount')}</dt>
            <dd data-testid="cart-discount">−{money(cart.discount)}</dd>
          </div>
          <div className="flex justify-between border-t border-dashed pt-2 text-lg font-extrabold">
            <dt>{t('cart.total')}</dt>
            <dd data-testid="cart-total">{money(cart.total)}</dd>
          </div>
        </dl>
        <p className="text-xs text-gray-500">{t('cart.deliveryNote', { amount: money(cart.freeDeliveryFrom).replace(' ₼', '') })}</p>
        <p className="text-xs text-gray-500">{t('cart.minOrder', { amount: money(cart.minOrder).replace(' ₼', '') })}</p>
        <Link href={`/${locale}/checkout`} className="btn-primary w-full py-3" data-testid="cart-checkout">
          {t('cart.checkout')}
        </Link>
      </aside>
    </div>
  );
}

export default function CartPage() {
  return (
    <RequireBuyer>
      <CartInner />
    </RequireBuyer>
  );
}
