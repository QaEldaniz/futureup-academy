'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, type Category, type Page, type ProductSummary } from '@/lib/api';
import { useLab } from '@/lib/lab-context';
import { ProductCard } from '@/components/ProductCard';
import { ErrorNote } from '@/components/ErrorNote';

export default function HomePage() {
  const { t, locale } = useLab();
  const [categories, setCategories] = useState<Category[]>([]);
  const [popular, setPopular] = useState<ProductSummary[]>([]);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    Promise.all([
      api<Category[]>(`/categories?lang=${locale}`),
      api<Page<ProductSummary>>(`/products?sort=popular&limit=8&inStock=true&lang=${locale}`),
    ])
      .then(([c, p]) => {
        setCategories(c);
        setPopular(p.items);
      })
      .catch(setError);
  }, [locale]);

  return (
    <div className="space-y-10" data-testid="home-page">
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-brand-500 via-brand-500 to-sea-600 p-6 text-white sm:p-10">
        <div className="max-w-xl">
          <span className="mb-3 inline-block rounded-full bg-white/20 px-3 py-1 text-xs font-semibold" data-testid="home-promo">
            {t('home.promo')}
          </span>
          <h1 className="text-3xl font-black tracking-tight sm:text-4xl" data-testid="home-title">
            {t('home.hero.title')}
          </h1>
          <p className="mt-3 text-white/90">{t('home.hero.subtitle')}</p>
          <Link href={`/${locale}/catalog`} className="btn mt-6 bg-white text-brand-700 hover:bg-brand-50" data-testid="home-cta">
            {t('home.hero.cta')}
          </Link>
        </div>
        <div className="pointer-events-none absolute -right-6 -bottom-10 hidden text-[10rem] opacity-30 sm:block" aria-hidden>
          🛍️
        </div>
      </section>

      <ErrorNote error={error} />

      <section>
        <h2 className="mb-4 text-xl font-bold">{t('home.categories')}</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5" data-testid="home-categories">
          {categories.map((c) => (
            <Link
              key={c.id}
              href={`/${locale}/catalog?category=${c.slug}`}
              className="card flex items-center gap-3 p-3 transition hover:border-brand-300"
              data-testid="category-tile"
              data-slug={c.slug}
            >
              <span className="text-2xl">{c.icon}</span>
              <span className="text-sm leading-tight font-semibold">
                {c.name}
                <span className="block text-xs font-normal text-gray-400">{c.productsCount}</span>
              </span>
            </Link>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-4 text-xl font-bold">{t('home.popular')}</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" data-testid="home-popular">
          {popular.map((p) => (
            <ProductCard key={p.id} product={p} />
          ))}
        </div>
      </section>
    </div>
  );
}
