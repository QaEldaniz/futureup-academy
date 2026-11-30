'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Star } from 'lucide-react';
import { api, type Cart, type ProductDetail } from '@/lib/api';
import { useLab } from '@/lib/lab-context';
import { ProductThumb } from '@/components/ProductCard';
import { ErrorNote } from '@/components/ErrorNote';
import { productPagePrice } from '@/lib/ui-features';

export default function ProductPage() {
  const { id } = useParams<{ id: string }>();
  const { t, locale, money, user, refreshCart, features } = useLab();
  const [product, setProduct] = useState<ProductDetail | null>(null);
  const [qty, setQty] = useState(1);
  const [error, setError] = useState<unknown>(null);
  const [added, setAdded] = useState(false);

  useEffect(() => {
    api<ProductDetail>(`/products/${encodeURIComponent(id)}?lang=${locale}`).then(setProduct).catch(setError);
  }, [id, locale]);

  if (!product) {
    return error ? <ErrorNote error={error} /> : <p className="py-16 text-center text-gray-500">{t('common.loading')}</p>;
  }

  return (
    <div className="grid gap-8 md:grid-cols-2" data-testid="product-page" data-sku={product.sku}>
      <ProductThumb product={product} size="lg" />
      <div className="space-y-4">
        <Link href={`/${locale}/catalog?category=${product.category.slug}`} className="text-sm font-semibold text-sea-700 hover:underline" data-testid="product-category">
          {product.category.icon} {product.category.name}
        </Link>
        <h1 className="text-2xl font-extrabold leading-tight" data-testid="product-name">
          {product.name}
        </h1>
        <div className="flex items-center gap-3 text-sm text-gray-600">
          <span className="flex items-center gap-1" data-testid="product-rating">
            <Star className="h-4 w-4 fill-amber-400 text-amber-400" /> {product.rating.toFixed(1)}
          </span>
          <span>
            {product.reviewsCount} {t('product.reviews')}
          </span>
          <span className="font-mono text-xs" data-testid="product-sku">
            {t('product.sku')}: {product.sku}
          </span>
        </div>
        <div className="flex items-baseline gap-3">
          <span className="text-3xl font-black" data-testid="product-price">
            {productPagePrice(product.price, features, money)}
          </span>
          {product.oldPrice ? (
            <span className="text-gray-400 line-through" data-testid="product-old-price">
              {productPagePrice(product.oldPrice, features, money)}
            </span>
          ) : null}
          {product.discountPercent ? (
            <span className="rounded-lg bg-red-50 px-2 py-0.5 text-sm font-bold text-red-600" data-testid="product-badge">
              −{product.discountPercent}%
            </span>
          ) : null}
        </div>
        <p className="text-gray-700" data-testid="product-description">
          {product.description}
        </p>
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <dt className="text-gray-500">{t('product.seller')}</dt>
          <dd data-testid="product-seller">
            {product.seller.name} · ★ {product.seller.rating}
          </dd>
          <dt className="text-gray-500">{t('product.weight')}</dt>
          <dd data-testid="product-weight">{product.weightKg} kg</dd>
          <dt className="text-gray-500">{t('product.inStock')}</dt>
          <dd data-testid="product-stock" className={product.stock > 0 && product.stock <= 5 ? 'font-semibold text-amber-700' : product.stock === 0 ? 'font-semibold text-red-600' : ''}>
            {/* CAT-3: available = stock − reserved; 1–5 → «Осталось N шт.», 0 → «Нет в наличии» */}
            {product.stock === 0 ? t('product.outOfStock') : product.stock <= 5 ? t('product.left', { n: product.stock }) : product.stock}
          </dd>
        </dl>

        <div className="flex items-end gap-3">
          <div>
            <label className="label" htmlFor="qty">
              {t('product.quantity')}
            </label>
            <input
              id="qty"
              type="number"
              min={1}
              max={99}
              className="input w-24"
              value={qty}
              onChange={(e) => setQty(Number(e.target.value))}
              data-testid="product-qty"
            />
          </div>
          {user ? (
            <button
              type="button"
              className="btn-primary flex-1 py-3"
              disabled={!product.inStock}
              data-testid="add-to-cart"
              onClick={async () => {
                setError(null);
                try {
                  const cart = await api<Cart>(`/cart/items?lang=${locale}`, { method: 'POST', body: { productId: product.id, quantity: qty } });
                  await refreshCart(cart);
                  setAdded(true);
                  setTimeout(() => setAdded(false), 2500);
                } catch (e) {
                  setError(e);
                }
              }}
            >
              {product.inStock ? t('product.addToCart') : t('product.outOfStock')}
            </button>
          ) : (
            <Link href={`/${locale}/login`} className="btn-primary flex-1 py-3" data-testid="add-to-cart-login">
              {t('product.addToCart')}
            </Link>
          )}
        </div>
        {added ? (
          <p className="rounded-xl bg-sea-50 px-3 py-2 text-sm font-semibold text-sea-800" data-testid="add-to-cart-success">
            {t('product.added')}
          </p>
        ) : null}
        <ErrorNote error={error} />
      </div>
    </div>
  );
}
