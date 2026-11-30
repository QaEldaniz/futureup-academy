'use client';

import Link from 'next/link';
import { Star } from 'lucide-react';
import type { ProductSummary } from '@/lib/api';
import { useLab } from '@/lib/lab-context';

const TINTS = ['bg-brand-50', 'bg-sea-50', 'bg-amber-50', 'bg-rose-50', 'bg-lime-50', 'bg-sky-50'];

export function ProductThumb({ product, size = 'md' }: { product: Pick<ProductSummary, 'sku' | 'category'>; size?: 'md' | 'lg' }) {
  const tint = TINTS[Number(product.sku.replace(/\D/g, '')) % TINTS.length];
  return (
    <div className={`grid place-items-center rounded-xl ${tint} ${size === 'lg' ? 'aspect-square text-8xl' : 'aspect-[4/3] text-5xl'}`} aria-hidden>
      {product.category.icon ?? '🛍️'}
    </div>
  );
}

export function ProductCard({ product }: { product: ProductSummary }) {
  const { locale, money, t } = useLab();
  return (
    <Link
      href={`/${locale}/product/${product.sku}`}
      className="card group flex flex-col gap-2 p-3 transition hover:-translate-y-0.5 hover:shadow-md"
      data-testid="product-card"
      data-sku={product.sku}
    >
      <ProductThumb product={product} />
      <div className="flex items-baseline gap-2">
        <span className="text-lg font-extrabold text-ink" data-testid="product-card-price">
          {money(product.price)}
        </span>
        {product.oldPrice ? (
          <span className="text-xs text-gray-400 line-through" data-testid="product-card-old-price">
            {money(product.oldPrice)}
          </span>
        ) : null}
      </div>
      <p className="line-clamp-2 min-h-10 text-sm leading-snug text-gray-800 group-hover:text-brand-700" data-testid="product-card-name">
        {product.name}
      </p>
      <div className="mt-auto flex items-center justify-between text-xs text-gray-500">
        <span className="flex items-center gap-1" data-testid="product-card-rating">
          <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
          {product.rating.toFixed(1)} · {product.reviewsCount}
        </span>
        {product.inStock ? (
          <span className="font-medium text-sea-700">{t('product.inStock')}</span>
        ) : (
          <span className="font-medium text-red-600" data-testid="product-card-out-of-stock">
            {t('product.outOfStock')}
          </span>
        )}
      </div>
      <span className="truncate text-[11px] text-gray-400" data-testid="product-card-seller">
        {product.seller.name} · {product.seller.district}
      </span>
    </Link>
  );
}
