'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Minus, Plus, Trash2 } from 'lucide-react';
import { api, type Cart } from '@/lib/api';
import { useLab } from '@/lib/lab-context';
import { mergeCartAfterQuantityChange, promoBlockStyle } from '@/lib/ui-features';
import { ErrorNote } from '@/components/ErrorNote';
import { RequireBuyer } from '@/components/RequireBuyer';

/** CART-2…CART-9: lines with quantity, promo code, the 4-line «Итого» block (CART-6), minimum order (CART-7). */
function CartInner() {
  const { t, locale, money, refreshCart, features } = useLab();
  const router = useRouter();
  const [cart, setCart] = useState<Cart | null>(null);
  const [code, setCode] = useState('');
  const [qtyDraft, setQtyDraft] = useState<Record<string, string>>({});
  const [confirmClear, setConfirmClear] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [promoError, setPromoError] = useState<unknown>(null);

  const apply = useCallback(
    async (p: Promise<Cart>, setErr: (e: unknown) => void = setError, merge?: (prev: Cart, next: Cart) => Cart) => {
      setErr(null);
      try {
        const c = await p;
        setCart((prev) => (prev && merge ? merge(prev, c) : c));
        setQtyDraft({});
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
    apply(api<Cart>(`/cart/items/${productId}?lang=${locale}`, { method: 'PATCH', body: { quantity } }), setError, (prev, next) =>
      mergeCartAfterQuantityChange(prev, next, features),
    );

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]" data-testid="cart-page">
      <section className="min-w-0 space-y-3">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold">{t('cart.title')}</h1>
          {confirmClear ? (
            <span className="flex items-center gap-2 text-sm" data-testid="cart-clear-confirm">
              {t('cart.clearConfirm')}
              <button type="button" className="font-semibold text-red-600" onClick={() => { setConfirmClear(false); void apply(api<Cart>(`/cart?lang=${locale}`, { method: 'DELETE' })); }} data-testid="cart-clear-yes">
                {t('common.yes')}
              </button>
              <button type="button" className="text-gray-500" onClick={() => setConfirmClear(false)} data-testid="cart-clear-no">
                {t('common.no')}
              </button>
            </span>
          ) : (
            <button type="button" className="text-sm text-gray-500 hover:text-red-600" onClick={() => setConfirmClear(true)} data-testid="cart-clear">
              {t('cart.clear')}
            </button>
          )}
        </div>
        <ul className="space-y-3" data-testid="cart-items">
          {cart.items.map((i) => (
            <li key={i.productId} className={`card flex flex-wrap items-center gap-3 p-3 ${i.outOfStock ? 'opacity-60' : ''}`} data-testid="cart-item" data-sku={i.sku}>
              <div className="min-w-0 flex-1">
                <Link href={`/${locale}/product/${i.sku}`} className="font-semibold hover:text-brand-700" data-testid="cart-item-name">
                  {i.name}
                </Link>
                <p className="text-xs text-gray-500">
                  {i.sku} · <span data-testid="cart-item-price">{money(i.unitPrice)}</span>
                  {i.outOfStock ? <span className="ml-2 font-semibold text-red-600" data-testid="cart-item-out-of-stock">{t('product.outOfStock')}</span> : null}
                </p>
              </div>
              <div className="flex items-center gap-1">
                <button type="button" className="btn-ghost h-8 w-8 p-0" onClick={() => setQty(i.productId, i.quantity - 1)} disabled={i.quantity <= 1} data-testid="cart-item-dec" aria-label="−">
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <input
                  className="input h-8 w-14 px-1 text-center font-semibold"
                  inputMode="numeric"
                  maxLength={3}
                  aria-label={t('cart.quantity')}
                  value={qtyDraft[i.productId] ?? String(i.quantity)}
                  onChange={(e) => setQtyDraft({ ...qtyDraft, [i.productId]: e.target.value.replace(/\D/g, '') })}
                  onBlur={() => {
                    const v = qtyDraft[i.productId];
                    if (v !== undefined && v !== String(i.quantity)) void setQty(i.productId, Math.max(1, Number(v) || 1));
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                  }}
                  data-testid="cart-item-qty"
                />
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
        {cart.warnings.map((w, idx) => (
          <p key={`${w.code}-${idx}`} className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800" data-testid="cart-warning" data-code={w.code}>
            {w.message}
          </p>
        ))}
      </section>

      <aside className="card h-fit space-y-4 p-4" data-testid="cart-summary">
        <form
          style={promoBlockStyle(features)}
          onSubmit={(e) => {
            e.preventDefault();
            void apply(api<Cart>(`/cart/promo?lang=${locale}`, { method: 'POST', body: { code } }), setPromoError);
          }}
          data-testid="promo-block"
        >
          <label className="label" htmlFor="promo">
            {t('cart.promo')}
          </label>
          {cart.promos.map((p, idx) => (
            <div key={`${p.code}-${idx}`} className="mb-2 flex items-center justify-between rounded-xl bg-sea-50 px-3 py-2 text-sm" data-testid="promo-line">
              <span>
                <b data-testid="promo-applied">{p.code}</b> <span className="text-gray-600">−{money(p.discount)}</span>
              </span>
              <button type="button" className="text-xs text-red-600 hover:underline" onClick={() => apply(api<Cart>(`/cart/promo?lang=${locale}`, { method: 'DELETE' }))} data-testid="promo-remove">
                {t('cart.removePromo')}
              </button>
            </div>
          ))}
          <div className="flex gap-2">
            <input id="promo" className="input" placeholder={t('cart.promoPlaceholder')} value={code} onChange={(e) => setCode(e.target.value)} data-testid="promo-input" />
            <button type="submit" className="btn-secondary" disabled={!code} data-testid="promo-apply">
              {t('cart.apply')}
            </button>
          </div>
          {cart.notice ? (
            <p className="mt-2 rounded-lg bg-sea-50 px-2 py-1 text-xs text-sea-800" data-testid="promo-notice">
              {cart.notice}
            </p>
          ) : null}
          <ErrorNote error={promoError} testId="promo-error" />
        </form>

        <dl className="space-y-2 text-sm" data-testid="cart-totals">
          <div className="flex justify-between">
            <dt>
              {t('cart.subtotal')} ({cart.itemsCount})
            </dt>
            <dd data-testid="cart-subtotal">{money(cart.subtotal)}</dd>
          </div>
          <div className="flex justify-between text-sea-700">
            <dt>{t('cart.promoDiscount')}</dt>
            <dd data-testid="cart-discount">−{money(cart.discount)}</dd>
          </div>
          <div className="flex justify-between text-gray-500">
            <dt>{t('cart.delivery')}</dt>
            <dd data-testid="cart-delivery">{t('cart.deliveryAtCheckout')}</dd>
          </div>
          <div className="flex justify-between border-t border-dashed pt-2 text-lg font-extrabold">
            <dt>{t('cart.total')}</dt>
            <dd data-testid="cart-total">{money(cart.total)}</dd>
          </div>
        </dl>
        <p className="text-xs text-gray-500">{t('cart.deliveryNote', { amount: money(cart.freeDeliveryFrom).replace(' ₼', '') })}</p>
        {cart.minOrderMessage ? (
          <p className="rounded-lg bg-red-50 px-2 py-1 text-sm text-red-700" data-testid="cart-min-order">
            {cart.minOrderMessage}
          </p>
        ) : null}
        <button type="button" className="btn-primary w-full py-3" disabled={!cart.canCheckout} onClick={() => router.push(`/${locale}/checkout`)} data-testid="cart-checkout">
          {t('cart.checkout')}
        </button>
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
