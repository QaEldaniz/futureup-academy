import { bug } from '@futureup/lab-bugs';
import type { FastifyInstance } from 'fastify';
import type { Prisma } from '../db.js';
import { productDetailDto, productInclude, productSummaryDto } from '../lib/dto.js';
import { badRequest, notFound } from '../lib/errors.js';
import { langOf, pick } from '../lib/i18n.js';
import { errors, langQuery, TENANT_SECURITY } from '../schemas.js';

interface ProductQuery {
  q?: string;
  category?: string;
  seller?: string;
  district?: string;
  priceMin?: number;
  priceMax?: number;
  rating?: number;
  inStock?: boolean;
  sort?: 'popular' | 'price_asc' | 'price_desc' | 'rating' | 'new';
  page: number;
  limit: number;
  lang?: string;
}

const SORTS: Record<NonNullable<ProductQuery['sort']>, Prisma.ProductOrderByWithRelationInput[]> = {
  popular: [{ reviewsCount: 'desc' }, { sku: 'asc' }],
  price_asc: [{ price: 'asc' }, { sku: 'asc' }],
  price_desc: [{ price: 'desc' }, { sku: 'asc' }],
  rating: [{ rating: 'desc' }, { reviewsCount: 'desc' }, { sku: 'asc' }],
  new: [{ createdAt: 'desc' }, { sku: 'asc' }],
};

export async function catalogRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { lang?: string } }>('/categories', {
    schema: {
      tags: ['Catalog'],
      summary: 'Categories',
      security: TENANT_SECURITY,
      querystring: { type: 'object', properties: { ...langQuery } },
      response: { 200: { type: 'array', items: { $ref: 'Category#' } }, ...errors(401) },
    },
    handler: async (request) => {
      const lang = langOf(request.query, request.headers['accept-language']);
      const rows = await app.prisma.category.findMany({
        where: { tenantId: request.lab!.tenant.id },
        orderBy: { position: 'asc' },
        include: { _count: { select: { products: true } } },
      });
      return rows.map((c) => ({ id: c.id, slug: c.slug, name: pick(c, 'name', lang), icon: c.icon, productsCount: c._count.products }));
    },
  });

  app.get<{ Querystring: ProductQuery }>('/products', {
    schema: {
      tags: ['Catalog'],
      summary: 'Product list: search, filters, sort, pagination',
      description:
        'CAT-5…10, API-3/18. `q` (2–100 chars) searches the name in az/ru/en and the exact SKU, case-insensitive. ' +
        'Price bounds are inclusive and apply to the current price; priceMin > priceMax → 400. `district` — seller districts ' +
        '(codes, comma-separated). `limit` 1–100 (default 24).',
      security: TENANT_SECURITY,
      querystring: {
        type: 'object',
        additionalProperties: false,
        properties: {
          q: { type: 'string', maxLength: 100, description: 'Search text' },
          category: { type: 'string', description: 'Category slug or id' },
          seller: { type: 'string', description: 'Seller id' },
          district: { type: 'string', description: 'Seller district codes, comma-separated: nasimi,khatai' },
          priceMin: { type: 'number', minimum: 0, maximum: 99999.99, description: 'Price from, AZN (inclusive)' },
          priceMax: { type: 'number', minimum: 0, maximum: 99999.99, description: 'Price to, AZN (inclusive)' },
          rating: { type: 'number', minimum: 0, maximum: 5, description: 'Rating at least (inclusive)' },
          inStock: { type: 'boolean', description: 'Only products in stock' },
          sort: { type: 'string', enum: ['popular', 'price_asc', 'price_desc', 'rating', 'new'], default: 'popular' },
          page: { type: 'integer', minimum: 1, default: 1 },
          limit: { type: 'integer', minimum: 1, maximum: 100, default: 24 },
          ...langQuery,
        },
      },
      response: { 200: { $ref: 'ProductPage#' }, ...errors(400, 401) },
    },
    handler: async (request) => {
      const tenantId = request.lab!.tenant.id;
      const lang = langOf(request.query, request.headers['accept-language']);
      const { q, category, seller, district, priceMin, priceMax, rating, inStock, page, limit } = request.query;
      if (priceMin !== undefined && priceMax !== undefined && priceMin > priceMax) {
        throw badRequest('PRICE_RANGE_INVALID', 'Minimum price cannot be greater than maximum price', 'priceMin');
      }
      const sort = request.query.sort ?? 'popular';

      const where: Prisma.ProductWhereInput = { tenantId, isActive: true };
      const and: Prisma.ProductWhereInput[] = [];
      if (q !== undefined && q.trim() !== '') {
        const term = q.trim();
        if (term.length < 2) throw badRequest('QUERY_TOO_SHORT', 'Search query must be at least 2 characters', 'q');
        and.push({
          OR: [
            { nameAz: { contains: term, mode: 'insensitive' } },
            { nameRu: { contains: term, mode: 'insensitive' } },
            { nameEn: { contains: term, mode: 'insensitive' } },
            { sku: { equals: term.toUpperCase() } },
          ],
        });
      }
      if (category) and.push({ category: { OR: [{ slug: category }, { id: category }] } });
      if (seller) and.push({ sellerId: seller });
      if (district) {
        const codes = district.split(',').map((c) => c.trim()).filter(Boolean);
        and.push({ seller: { district: { code: { in: codes } } } });
      }
      const price: Prisma.DecimalFilter<'Product'> = {};
      if (priceMin !== undefined) price.gte = priceMin;
      if (priceMax !== undefined) {
        // BUG-CAT-02: kopecks are dropped — everything up to priceMax + 0.99 passes (10 → 10.99).
        price.lte = bug('BUG-CAT-02') ? Math.floor(priceMax) + 0.99 : priceMax;
      }
      if (Object.keys(price).length) and.push({ price });
      if (rating !== undefined) and.push({ rating: { gte: rating } });
      if (inStock) and.push({ stock: { quantity: { gt: 0 } } });
      if (and.length) where.AND = and;

      const total = await app.prisma.product.count({ where });
      let rows;
      if (sort === 'price_asc' && bug('BUG-CAT-07')) {
        // BUG-CAT-07: "cheapest first" compares prices as strings ("18.00" < "2.35").
        // Prices are compared as their 2-decimal text, like ORDER BY price::text.
        const all = await app.prisma.product.findMany({ where, include: productInclude });
        const txt = (d: { toFixed(n: number): string }) => d.toFixed(2);
        all.sort((a, b) => (txt(a.price) < txt(b.price) ? -1 : txt(a.price) > txt(b.price) ? 1 : a.sku.localeCompare(b.sku)));
        rows = all.slice((page - 1) * limit, page * limit);
      } else {
        rows = await app.prisma.product.findMany({ where, include: productInclude, orderBy: SORTS[sort], skip: (page - 1) * limit, take: limit });
      }
      return {
        items: rows.map((p) => productSummaryDto(p, lang)),
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      };
    },
  });

  app.get<{ Params: { id: string }; Querystring: { lang?: string } }>('/products/:id', {
    schema: {
      tags: ['Catalog'],
      summary: 'Product card',
      description: 'By id (uuid) or SKU (FM-1042).',
      security: TENANT_SECURITY,
      params: { type: 'object', required: ['id'], properties: { id: { type: 'string', minLength: 1, maxLength: 64 } } },
      querystring: { type: 'object', properties: { ...langQuery } },
      response: { 200: { $ref: 'ProductDetail#' }, ...errors(401, 404) },
    },
    handler: async (request) => {
      const tenantId = request.lab!.tenant.id;
      const lang = langOf(request.query, request.headers['accept-language']);
      const id = request.params.id;
      const isSku = /^FM-\d+$/i.test(id);
      const product = await app.prisma.product.findFirst({
        where: isSku ? { tenantId, sku: id.toUpperCase() } : { tenantId, id },
        include: productInclude,
      });
      if (!product) throw notFound('Product');
      return productDetailDto(product, lang);
    },
  });
}
