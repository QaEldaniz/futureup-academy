'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { api, type Category, type District, type Page, type ProductSummary } from '@/lib/api';
import { useLab } from '@/lib/lab-context';
import { ProductCard } from '@/components/ProductCard';
import { ErrorNote } from '@/components/ErrorNote';

const SORTS = ['popular', 'price_asc', 'price_desc', 'rating', 'new'] as const;
const FILTER_KEYS = ['q', 'category', 'district', 'priceMin', 'priceMax', 'rating', 'inStock', 'sort', 'page'] as const;

function CatalogInner() {
  const { t, locale } = useLab();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [categories, setCategories] = useState<Category[]>([]);
  const [districts, setDistricts] = useState<District[]>([]);
  const [data, setData] = useState<Page<ProductSummary> | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);

  // form state mirrors the URL (shareable, back/forward friendly)
  const [minPrice, setMinPrice] = useState(params.get('priceMin') ?? '');
  const [maxPrice, setMaxPrice] = useState(params.get('priceMax') ?? '');
  const [minRating, setMinRating] = useState(params.get('rating') ?? '');
  const [inStock, setInStock] = useState(params.get('inStock') === 'true');

  const query = useMemo(() => {
    const qs = new URLSearchParams();
    for (const k of FILTER_KEYS) {
      const v = params.get(k);
      if (v) qs.set(k, v);
    }
    qs.set('limit', '24');
    qs.set('lang', locale);
    return qs.toString();
  }, [params, locale]);

  useEffect(() => {
    api<Category[]>(`/categories?lang=${locale}`).then(setCategories).catch(() => undefined);
    api<District[]>(`/delivery/districts?lang=${locale}`).then(setDistricts).catch(() => undefined);
  }, [locale]);

  useEffect(() => {
    setLoading(true);
    setError(null);
    api<Page<ProductSummary>>(`/products?${query}`)
      .then(setData)
      .catch((e) => {
        setError(e);
        setData(null);
      })
      .finally(() => setLoading(false));
  }, [query]);

  const update = (patch: Record<string, string | null>) => {
    const qs = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === '') qs.delete(k);
      else qs.set(k, v);
    }
    if (!('page' in patch)) qs.delete('page');
    router.push(`${pathname}?${qs.toString()}`);
  };

  const page = Number(params.get('page') ?? 1);

  return (
    <div className="grid gap-6 md:grid-cols-[240px_1fr]" data-testid="catalog-page">
      <aside className="card h-fit space-y-4 p-4" data-testid="catalog-filters">
        <h2 className="font-bold">{t('catalog.filters')}</h2>
        <div>
          <label className="label" htmlFor="f-category">
            {t('catalog.category')}
          </label>
          <select
            id="f-category"
            className="input"
            value={params.get('category') ?? ''}
            onChange={(e) => update({ category: e.target.value || null })}
            data-testid="filter-category"
          >
            <option value="">{t('catalog.allCategories')}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.slug}>
                {c.icon} {c.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="f-district">
            {t('catalog.district')}
          </label>
          <select
            id="f-district"
            className="input"
            value={params.get('district') ?? ''}
            onChange={(e) => update({ district: e.target.value || null })}
            data-testid="filter-district"
          >
            <option value="">{t('catalog.allDistricts')}</option>
            {districts.map((d) => (
              <option key={d.id} value={d.code}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            update({ priceMin: minPrice, priceMax: maxPrice, rating: minRating, inStock: inStock ? 'true' : null });
          }}
        >
          <div>
            <span className="label">{t('catalog.price')}</span>
            <div className="flex gap-2">
              <input
                className="input"
                inputMode="decimal"
                placeholder={t('catalog.priceFrom')}
                value={minPrice}
                onChange={(e) => setMinPrice(e.target.value)}
                data-testid="filter-min-price"
                aria-label={`${t('catalog.price')} ${t('catalog.priceFrom')}`}
              />
              <input
                className="input"
                inputMode="decimal"
                placeholder={t('catalog.priceTo')}
                value={maxPrice}
                onChange={(e) => setMaxPrice(e.target.value)}
                data-testid="filter-max-price"
                aria-label={`${t('catalog.price')} ${t('catalog.priceTo')}`}
              />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="f-rating">
              {t('catalog.rating')}
            </label>
            <select id="f-rating" className="input" value={minRating} onChange={(e) => setMinRating(e.target.value)} data-testid="filter-min-rating">
              <option value="">—</option>
              {['3', '4'].map((r) => (
                <option key={r} value={r}>
                  ★ {r}+
                </option>
              ))}
            </select>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={inStock} onChange={(e) => setInStock(e.target.checked)} data-testid="filter-in-stock" className="h-4 w-4 accent-brand-500" />
            {t('catalog.inStock')}
          </label>
          <div className="flex gap-2">
            <button type="submit" className="btn-primary flex-1" data-testid="filter-apply">
              {t('catalog.apply')}
            </button>
            <button
              type="button"
              className="btn-ghost"
              data-testid="filter-reset"
              onClick={() => {
                setMinPrice('');
                setMaxPrice('');
                setMinRating('');
                setInStock(false);
                router.push(pathname);
              }}
            >
              {t('catalog.reset')}
            </button>
          </div>
        </form>
      </aside>

      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold">
            {t('catalog.title')}
            {params.get('q') ? <span className="ml-2 text-base font-normal text-gray-500">«{params.get('q')}»</span> : null}
          </h1>
          <div className="flex items-center gap-2 text-sm">
            <span className="text-gray-500" data-testid="catalog-total">
              {t('catalog.found')}: {data?.total ?? '…'}
            </span>
            <select
              className="input w-auto"
              value={params.get('sort') ?? 'popular'}
              onChange={(e) => update({ sort: e.target.value })}
              data-testid="sort-select"
              aria-label={t('catalog.sort')}
            >
              {SORTS.map((s) => (
                <option key={s} value={s}>
                  {t(`sort.${s}`)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <ErrorNote error={error} />

        {data && data.items.length === 0 ? (
          <div className="card p-10 text-center text-gray-500" data-testid="catalog-empty">
            {t('catalog.empty')}
          </div>
        ) : null}

        <div className={`grid grid-cols-2 gap-3 lg:grid-cols-3 ${loading ? 'opacity-60' : ''}`} data-testid="product-grid">
          {data?.items.map((p) => (
            <ProductCard key={p.id} product={p} />
          ))}
        </div>

        {data && data.totalPages > 1 ? (
          <nav className="flex items-center justify-center gap-3 pt-2" data-testid="pagination">
            <button type="button" className="btn-ghost" disabled={page <= 1} onClick={() => update({ page: String(page - 1) })} data-testid="page-prev">
              {t('catalog.prev')}
            </button>
            <span className="text-sm text-gray-600" data-testid="page-current">
              {t('catalog.page')} {page} / {data.totalPages}
            </span>
            <button
              type="button"
              className="btn-ghost"
              disabled={page >= data.totalPages}
              onClick={() => update({ page: String(page + 1) })}
              data-testid="page-next"
            >
              {t('catalog.next')}
            </button>
          </nav>
        ) : null}
      </section>
    </div>
  );
}

export default function CatalogPage() {
  return (
    <Suspense>
      <CatalogInner />
    </Suspense>
  );
}
