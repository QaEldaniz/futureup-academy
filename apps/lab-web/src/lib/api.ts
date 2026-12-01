'use client';

/** Browser-side client for /api/lab/* (same origin; Next or nginx forwards to lab-api). */

const TENANT_KEY = 'fm.tenantToken';
const BUYER_KEY = 'fm.buyerToken';

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    /* private mode — tokens live only in memory for this tab */
  }
}

export const tokens = {
  tenant: () => read(TENANT_KEY),
  buyer: () => read(BUYER_KEY),
  setTenant: (t: string | null) => write(TENANT_KEY, t),
  setBuyer: (t: string | null) => write(BUYER_KEY, t),
};

export class LabApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public requestId: string | null,
    public field?: string,
    /** API-4 `error.fields`: message per invalid field. */
    public fields?: Record<string, string>,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown; lang?: string } = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const tenant = tokens.tenant();
  const buyer = tokens.buyer();
  if (tenant) headers['X-Lab-Tenant'] = tenant;
  if (buyer) headers.Authorization = `Bearer ${buyer}`;
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  // API-4: MSG texts come in the language of Accept-Language — the interface language by default.
  const lang = init.lang ?? (typeof document !== 'undefined' ? document.documentElement.lang : '');
  if (lang) headers['Accept-Language'] = lang;

  const res = await fetch(`/api/lab${path}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: 'no-store',
  });
  const requestId = res.headers.get('x-request-id');
  const text = await res.text();
  const data = text ? safeJson(text) : null;
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string; field?: string; fields?: Record<string, string> } } | null)?.error;
    if (res.status === 401 && (err?.code === 'SESSION_EXPIRED' || err?.code === 'UNAUTHORIZED')) tokens.setBuyer(null);
    throw new LabApiError(res.status, err?.code ?? 'HTTP_' + res.status, err?.message ?? res.statusText, requestId, err?.field, err?.fields);
  }
  return data as T;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// ---- API types (mirror the OpenAPI schemas at /api/lab/docs) ----
export interface Tenant {
  id: string;
  name: string;
  kind: string;
  release: string;
  environment: 'stage' | 'prod';
  effectiveEnvironment: 'stage' | 'prod';
  /** Opaque storefront switches (see lib/ui-features.ts). */
  features?: Record<string, boolean>;
}
export interface User {
  id: string;
  email: string;
  name: string;
  firstName?: string;
  lastName?: string;
  role?: 'buyer' | 'seller_admin' | 'support';
  phone: string | null;
  birthDate?: string | null;
}
export interface Category {
  id: string;
  slug: string;
  name: string;
  icon: string | null;
  productsCount?: number;
}
export interface ProductSummary {
  id: string;
  sku: string;
  name: string;
  price: string;
  oldPrice: string | null;
  discountPercent?: number | null;
  rating: number;
  reviewsCount: number;
  weightKg: number;
  inStock: boolean;
  stock: number;
  imageUrl: string | null;
  category: { id: string; slug: string; name: string; icon: string | null };
  seller: { id: string; name: string; district: string };
}
export interface ProductDetail extends ProductSummary {
  description: string;
  seller: { id: string; name: string; rating: number; phone: string; district: string };
}
export interface Page<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  /** CAT-12: nothing found → MSG-18 + popular products. */
  popular?: T[];
  message?: string;
}
export interface CartItem {
  productId: string;
  sku: string;
  name: string;
  unitPrice: string;
  quantity: number;
  lineTotal: string;
  available: number;
  outOfStock?: boolean;
}
export interface CartPromo {
  code: string;
  type: string;
  value: number;
  description: string;
  discount: string;
}
export interface Cart {
  items: CartItem[];
  promo: CartPromo | null;
  promos: CartPromo[];
  subtotal: string;
  discount: string;
  total: string;
  itemsCount: number;
  weightKg: number;
  minOrder: string;
  freeDeliveryFrom: string;
  canCheckout: boolean;
  minOrderMessage: string | null;
  notice: string | null;
  warnings: Array<{ code: string; message: string; productId?: string }>;
}
export interface District {
  id: string;
  code: string;
  name: string;
  zone: 'A' | 'B' | 'C';
}
export interface Slot {
  date: string;
  window: string;
  available: boolean;
  full: boolean;
}
export interface DeliveryQuote {
  fee: string;
  isFree: boolean;
  deliverable: boolean;
  zone: 'A' | 'B' | 'C';
  baseFee: string;
  weightFee: string;
  freeFrom: string;
  total: string;
}
export interface CheckoutPreview {
  subtotal: string;
  discount: string;
  deliveryFee: string;
  total: string;
  deliveryMethod: 'courier' | 'pickup';
  recipient: { name: string; phone: string };
}
export interface Order {
  id: string;
  number: string;
  status: string;
  deliveryMethod: 'courier' | 'pickup';
  items: Array<{ productId: string; sku: string; name: string; unitPrice: string; quantity: number; lineTotal: string }>;
  subtotal: string;
  discount: string;
  deliveryFee: string;
  total: string;
  promoCode: string | null;
  district: { id: string; name: string; zone: string } | null;
  street: string | null;
  apartment: string | null;
  comment: string | null;
  slot: { date: string; window: string } | null;
  recipient: { name: string | null; phone: string | null } | null;
  payment: { method: string; status: string; amount: string; cardLast4: string | null; at?: string } | null;
  refunds: Array<{ amount: string; reason: string | null; at: string }>;
  history: Array<{ from: string | null; to: string; reason: string | null; actor?: string | null; at: string }>;
  canCancel: boolean;
  canPay: boolean;
  payUntil: string | null;
  createdAt: string;
}
export interface OrderSummary {
  id: string;
  number: string;
  status: string;
  total: string;
  itemsCount: number;
  createdAt: string;
  buyer?: { name: string; email: string };
}
export interface LogEntry {
  requestId: string;
  method: string;
  path: string;
  status: number;
  ms: number;
  level: 'INFO' | 'WARN' | 'ERROR';
  message: string | null;
  errorCode: string | null;
  body: string | null;
  userId: string | null;
  createdAt: string;
}

/** POST /api/lab/sql — read-only console over the data of the sandbox. */
export interface SqlResult {
  columns: Array<{ name: string; type: string }>;
  rows: unknown[][];
  rowCount: number;
  truncated: boolean;
  ms: number;
}
export interface SqlSchema {
  enabled: boolean;
  rowLimit: number;
  timeoutMs: number;
  tables: Array<{ table: string; note: string; columns: Array<{ name: string; type: string }> }>;
}
