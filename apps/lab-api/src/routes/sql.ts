import type { FastifyInstance } from 'fastify';
import { ApiError } from '../lib/errors.js';
import { SQL_MAX_LENGTH, type SqlTableDoc } from '../lib/sql-console.js';
import { errors, TENANT_SECURITY } from '../schemas.js';

/**
 * «SQL» page of the stand (lessons 2.12–2.15): read-only SELECTs over the data of the CURRENT sandbox.
 * Security model — apps/lab-api/src/lib/sql-console.ts and docs/qa-lab/ARCHITECTURE.md §2б.
 */

/** Short descriptions shown next to the tables on the page (ru — the course language; az/en fall back to it). */
const TABLE_NOTES: Record<string, string> = {
  users: 'Покупатели, продавец-админ и поддержка (без паролей)',
  addresses: 'Адреса покупателей',
  districts: 'Районы Баку и зоны доставки A/B/C',
  delivery_tariffs: 'Базовый тариф зоны',
  slot_loads: 'Заранее занятые места в слотах доставки',
  sellers: 'Продавцы',
  categories: 'Категории каталога',
  products: 'Товары; stock / reserved — остаток и резерв',
  stock: 'Остатки товаров',
  carts: 'Корзины (одна на покупателя)',
  cart_items: 'Позиции корзин',
  cart_promos: 'Промокоды, применённые к корзине',
  promo_codes: 'Промокоды (таблица 8.3 SRS)',
  promo_redemptions: 'Использования промокодов',
  orders: 'Заказы; суммы — subtotal, discount, delivery_fee, total',
  order_items: 'Позиции заказов',
  order_status_history: 'История статусов заказа',
  payments: 'Оплаты (только последние 4 цифры карты)',
  refunds: 'Возвраты',
};

let schemaCache: SqlTableDoc[] | null = null;

export async function sqlRoutes(app: FastifyInstance) {
  const disabled = () => new ApiError(503, 'SQL_DISABLED', 'SQL console is not enabled on this stand');

  app.get('/sql/schema', {
    schema: {
      tags: ['SQL'],
      summary: 'Tables and columns available in the SQL console',
      security: TENANT_SECURITY,
      response: {
        200: {
          type: 'object',
          required: ['enabled', 'tables', 'rowLimit', 'timeoutMs'],
          properties: {
            enabled: { type: 'boolean' },
            rowLimit: { type: 'integer' },
            timeoutMs: { type: 'integer' },
            tables: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  table: { type: 'string' },
                  note: { type: 'string' },
                  columns: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, type: { type: 'string' } } } },
                },
              },
            },
          },
        },
        ...errors(401),
      },
    },
    handler: async () => {
      const console_ = app.sqlConsole;
      if (!console_) return { enabled: false, tables: [], rowLimit: app.labConfig.sqlRowLimit, timeoutMs: app.labConfig.sqlTimeoutMs };
      schemaCache ??= await console_.schema();
      return {
        enabled: true,
        rowLimit: app.labConfig.sqlRowLimit,
        timeoutMs: app.labConfig.sqlTimeoutMs,
        tables: schemaCache.map((t) => ({ ...t, note: TABLE_NOTES[t.table] ?? '' })),
      };
    },
  });

  app.post<{ Body: { query: string } }>('/sql', {
    config: { rateLimit: { max: app.labConfig.sqlRateLimitMax, timeWindow: '1 minute' } },
    schema: {
      tags: ['SQL'],
      summary: 'Run a read-only SELECT over the data of my sandbox',
      description:
        'One SELECT (or WITH … SELECT) statement over the tables of GET /sql/schema — only the rows of the current sandbox. ' +
        'Read-only transaction, statement timeout 3 s, at most 500 rows (`truncated: true` when there were more). ' +
        'INSERT / UPDATE / DELETE / DDL, several statements, system catalogs (pg_*, information_schema) → 400.',
      security: TENANT_SECURITY,
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['query'],
        properties: { query: { type: 'string', minLength: 1, maxLength: SQL_MAX_LENGTH, examples: ['SELECT number, total FROM orders ORDER BY created_at DESC LIMIT 5'] } },
      },
      response: {
        200: {
          type: 'object',
          required: ['columns', 'rows', 'rowCount', 'truncated', 'ms'],
          properties: {
            columns: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, type: { type: 'string' } } } },
            rows: { type: 'array', items: { type: 'array', items: {} } },
            rowCount: { type: 'integer' },
            truncated: { type: 'boolean' },
            ms: { type: 'integer' },
          },
        },
        ...errors(400, 401, 429, 503),
      },
    },
    handler: async (request) => {
      if (!app.sqlConsole) throw disabled();
      return app.sqlConsole.run(request.lab!.tenant.id, request.body.query);
    },
  });
}
