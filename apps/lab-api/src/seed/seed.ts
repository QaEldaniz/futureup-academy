import { randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import type { Prisma, PrismaClient } from '../db.js';
import { createRng } from '../lib/rng.js';
import { addDays, bakuDate } from '../lib/time.js';
import {
  ANCHOR_PRODUCTS,
  ANCHOR_SELLERS,
  BASE_TARIFF,
  CATEGORIES,
  DISTRICTS,
  GENERATED_SELLERS,
  PRODUCT_TEMPLATES,
  PROMO_CODES,
  RULES,
  TEST_ACCOUNTS,
} from './data.js';

export const PRODUCT_COUNT = 300;
/** The slot seeded as full (SRS: zone A, «завтра 12:00–14:00»). */
export const FULL_SLOT = { zone: 'A', window: '12:00-14:00', daysFromReset: 1 } as const;

let hashes: Map<string, string> | null = null;
async function accountHashes() {
  // bcrypt is slow on purpose; hash the test passwords once per process.
  if (!hashes) {
    hashes = new Map();
    for (const a of TEST_ACCOUNTS) hashes.set(a.key, await bcrypt.hash(a.password, 10));
  }
  return hashes;
}

function slugify(s: string) {
  return s
    .toLowerCase()
    .replace(/[əƏ]/g, 'e')
    .replace(/[ıİ]/g, 'i')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** Rounds like a real shop: 4.30, 12.90, 19.99, 149.00. */
function shopPrice(raw: number, r: () => number): number {
  if (raw < 20) {
    const tenth = Math.round(raw * 10) / 10;
    return r() < 0.2 ? Math.floor(raw) + 0.99 : Math.max(1, tenth);
  }
  const whole = Math.round(raw);
  const roll = r();
  if (roll < 0.3) return whole - 0.01;
  if (roll < 0.5) return whole - 0.1;
  return whole;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Deletes all shop data of a tenant (keeps the tenant row and its request logs). */
async function wipeTenant(tx: Prisma.TransactionClient, tenantId: string) {
  const where = { where: { tenantId } };
  await tx.refund.deleteMany(where);
  await tx.payment.deleteMany(where);
  await tx.orderStatusHistory.deleteMany(where);
  await tx.promoRedemption.deleteMany(where);
  await tx.orderItem.deleteMany(where);
  await tx.order.deleteMany(where);
  await tx.cartPromo.deleteMany(where);
  await tx.cartItem.deleteMany(where);
  await tx.cart.deleteMany(where);
  await tx.address.deleteMany(where);
  await tx.user.deleteMany(where);
  await tx.stock.deleteMany(where);
  await tx.product.deleteMany(where);
  await tx.promoCode.deleteMany(where);
  await tx.seller.deleteMany(where);
  await tx.category.deleteMany(where);
  await tx.deliveryTariff.deleteMany(where);
  await tx.slotLoad.deleteMany(where);
  await tx.district.deleteMany(where);
}

/**
 * Generates the tenant's shop (SRS appendix A + generated catalog): 12 districts in zones A/B/C,
 * 3 base tariffs, 8 categories, 40 sellers, 300 products (FM-1001…FM-1018 fixed, the rest generated),
 * 5 promo codes (§8.3; BAKU5 has 99 of 100 uses consumed), test buyers Aysel / Leyla / Tural
 * (Leyla has two delivered orders, 5 and 20 days old) and a full slot «tomorrow 12:00–14:00» in zone A.
 * Deterministic per `seed`; time-relative data (Leyla's orders, the full slot) is relative to the reset moment.
 */
export async function seedTenant(
  prisma: PrismaClient,
  tenantId: string,
  seed: number,
  now: Date = new Date(),
): Promise<{ ms: number; products: number }> {
  const started = Date.now();
  const rng = createRng(seed);
  const pw = await accountHashes();

  const districts = DISTRICTS.map((d) => ({
    id: randomUUID(),
    tenantId,
    code: d.code,
    nameAz: d.az,
    nameRu: d.ru,
    nameEn: d.en,
    zone: d.zone,
    distanceKm: d.distanceKm,
  }));
  const districtByCode = new Map(districts.map((d) => [d.code, d]));
  const tariffs = Object.entries(BASE_TARIFF).map(([zone, baseFee]) => ({ id: randomUUID(), tenantId, zone, baseFee }));
  const categories = CATEGORIES.map((c, i) => ({
    id: randomUUID(),
    tenantId,
    slug: c.slug,
    nameAz: c.az,
    nameRu: c.ru,
    nameEn: c.en,
    icon: c.icon,
    position: i,
  }));
  const catBySlug = new Map(categories.map((c) => [c.slug, c]));

  const mkSeller = (s: { name: string; district: string }) => ({
    id: randomUUID(),
    tenantId,
    slug: slugify(s.name),
    name: s.name,
    phone: `+994${rng.pick(['50', '51', '55', '70', '77', '99'])}${String(rng.int(1000000, 9999999))}`,
    rating: Math.round((3.6 + rng.next() * 1.4) * 10) / 10,
    districtId: districtByCode.get(s.district)!.id,
  });
  const anchorSellers = ANCHOR_SELLERS.map(mkSeller);
  const generatedSellers = GENERATED_SELLERS.map(mkSeller);
  const sellers = [...anchorSellers, ...generatedSellers];
  const sellerByName = new Map(sellers.map((s) => [s.name, s]));

  const products: Prisma.ProductCreateManyInput[] = [];
  const stocks: Prisma.StockCreateManyInput[] = [];
  const productBySku = new Map<string, Prisma.ProductCreateManyInput>();
  const push = (p: Prisma.ProductCreateManyInput, quantity: number) => {
    products.push(p);
    productBySku.set(p.sku, p);
    stocks.push({ id: randomUUID(), tenantId, productId: p.id!, quantity });
  };

  // 1. Appendix A: fixed products.
  ANCHOR_PRODUCTS.forEach((a, i) => {
    const seller = sellerByName.get(a.seller)!;
    push(
      {
        id: randomUUID(),
        tenantId,
        sku: a.sku,
        sellerId: seller.id,
        categoryId: catBySlug.get(a.category)!.id,
        nameAz: a.name.az,
        nameRu: a.name.ru,
        nameEn: a.name.en,
        descriptionAz: `${a.name.az}. Satıcı: ${seller.name}. Bakı üzrə çatdırılma.`,
        descriptionRu: `${a.name.ru}. Продавец: ${seller.name}. Доставка по Баку.`,
        descriptionEn: `${a.name.en}. Sold by ${seller.name}. Delivery across Baku.`,
        price: a.price,
        oldPrice: a.oldPrice,
        weightKg: a.weightKg,
        rating: Math.round((4 + rng.next()) * 10) / 10,
        reviewsCount: 120 + (ANCHOR_PRODUCTS.length - i) * 15,
        imageUrl: null,
        isActive: true,
        createdAt: addDays(now, -120 - i),
      },
      a.stock,
    );
  });

  // 2. Generated products: all (category, item, variant) combinations shuffled deterministically;
  //    a marketplace sells the same item from several sellers, so combos repeat with other sellers/prices.
  const combos: Array<{ cat: string; tpl: (typeof PRODUCT_TEMPLATES)[string]['items'][number]; variant: { az: string; ru: string; en: string } }> = [];
  for (const [cat, def] of Object.entries(PRODUCT_TEMPLATES)) {
    for (const tpl of def.items) for (const variant of def.variants) combos.push({ cat, tpl, variant });
  }
  for (let i = combos.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [combos[i], combos[j]] = [combos[j], combos[i]];
  }
  for (let i = 0; products.length < PRODUCT_COUNT; i++) {
    const sku = `FM-${1001 + products.length}`;
    const combo = combos[i % combos.length];
    const seller = rng.pick(generatedSellers);
    const [az, ru, en, min, max, weight] = combo.tpl;
    let price = shopPrice(min + rng.next() * (max - min), rng.next);
    // No generated price between 20 and 21 ₼: the «от 20 до 20» check of BUG-CAT-03 must list only the appendix-A thermos.
    if (price >= 20 && price < 21) price = 21;
    const hasOld = rng.chance(0.2);
    const stockRoll = rng.next();
    push(
      {
        id: randomUUID(),
        tenantId,
        sku,
        sellerId: seller.id,
        categoryId: catBySlug.get(combo.cat)!.id,
        nameAz: `${az}, ${combo.variant.az}`,
        nameRu: `${ru}, ${combo.variant.ru}`,
        nameEn: `${en}, ${combo.variant.en}`,
        descriptionAz: `${az}, ${combo.variant.az}. Satıcı: ${seller.name}. Bakı üzrə çatdırılma.`,
        descriptionRu: `${ru}, ${combo.variant.ru}. Продавец: ${seller.name}. Доставка по Баку.`,
        descriptionEn: `${en}, ${combo.variant.en}. Sold by ${seller.name}. Delivery across Baku.`,
        price: r2(price),
        oldPrice: hasOld ? r2(Math.ceil(price * (1.1 + rng.next() * 0.3))) : null,
        weightKg: Math.round(weight * (0.9 + rng.next() * 0.2) * 1000) / 1000,
        rating: Math.round((3 + rng.next() * 2) * 10) / 10,
        reviewsCount: rng.int(0, 100),
        imageUrl: null,
        isActive: true,
        createdAt: new Date(addDays(now, -rng.int(0, 90)).getTime() - i * 1000),
      },
      stockRoll < 0.05 ? 0 : stockRoll < 0.1 ? 1 : rng.int(2, 60),
    );
  }

  const promos = PROMO_CODES.map((p) => ({
    id: randomUUID(),
    tenantId,
    code: p.code,
    type: p.type,
    value: p.value,
    minOrder: p.minOrder ?? null,
    maxDiscount: p.maxDiscount ?? null,
    categorySlug: p.categorySlug ?? null,
    excludeDiscounted: p.excludeDiscounted ?? false,
    firstOrderOnly: p.firstOrderOnly ?? false,
    usageLimit: p.usageLimit ?? null,
    perUserLimit: p.perUserLimit ?? null,
    usedCount: p.usedCount ?? 0,
    validFrom: new Date(p.validFrom),
    validTo: new Date(p.validTo),
    isActive: p.isActive ?? true,
    descriptionRu: p.descriptionRu,
  }));

  const users = TEST_ACCOUNTS.map((a) => ({
    id: randomUUID(),
    tenantId,
    email: a.email,
    name: `${a.firstName} ${a.lastName}`,
    firstName: a.firstName,
    lastName: a.lastName,
    role: a.role,
    phone: a.phone,
    birthDate: new Date(`${a.birthDate}T00:00:00Z`),
    passwordHash: pw.get(a.key)!,
  }));
  const leyla = users[1];

  // Leyla Həsənova: two delivered orders (5 and 20 days ago), zone A, card 4111 …1111.
  const nasimi = districtByCode.get('nasimi')!;
  const history: Array<{ sku: string; qty: number; daysAgo: number }> = [
    { sku: 'FM-1015', qty: 1, daysAgo: 20 },
    { sku: 'FM-1002', qty: 2, daysAgo: 5 },
  ];
  const orders: Prisma.OrderCreateManyInput[] = [];
  const orderItems: Prisma.OrderItemCreateManyInput[] = [];
  const statusRows: Prisma.OrderStatusHistoryCreateManyInput[] = [];
  const payments: Prisma.PaymentCreateManyInput[] = [];
  history.forEach((h) => {
    const p = productBySku.get(h.sku)!;
    const created = addDays(now, -h.daysAgo - 1);
    const deliveredAt = addDays(now, -h.daysAgo);
    const subtotal = r2(Number(p.price) * h.qty);
    const fee = BASE_TARIFF.A; // < 30 ₼ → base tariff, weight < 5 kg → no surcharge
    const total = r2(subtotal + fee);
    const id = randomUUID();
    orders.push({
      id,
      tenantId,
      number: `FM-${bakuDate(created).replace(/-/g, '')}-0001`,
      userId: leyla.id,
      status: 'delivered',
      deliveryMethod: 'courier',
      recipientName: leyla.name,
      recipientPhone: leyla.phone,
      deliveredAt,
      districtId: nasimi.id,
      zone: 'A',
      street: 'Nizami küç. 42',
      apartment: '17',
      slotDate: bakuDate(addDays(created, 1)),
      slotWindow: '12:00-14:00',
      subtotal,
      discount: 0,
      deliveryFee: fee,
      total,
      weightKg: Number(p.weightKg) * h.qty,
      createdAt: created,
      updatedAt: deliveredAt,
    });
    orderItems.push({ id: randomUUID(), tenantId, orderId: id, productId: p.id!, sku: p.sku, name: p.nameRu, unitPrice: p.price, quantity: h.qty, lineTotal: subtotal });
    const steps: Array<[string, string, number, string]> = [
      ['created', 'paid', 2, 'gateway'],
      ['paid', 'assembling', 60, 'seller_admin'],
      ['assembling', 'delivering', 20 * 60, 'seller_admin'],
      ['delivering', 'delivered', 24 * 60, 'seller_admin'],
    ];
    for (const [from, to, min, actor] of steps) {
      statusRows.push({
        id: randomUUID(),
        tenantId,
        orderId: id,
        fromStatus: from as never,
        toStatus: to as never,
        actorRole: actor,
        reason: to === 'paid' ? 'card payment approved' : null,
        createdAt: new Date(created.getTime() + min * 60_000),
      });
    }
    payments.push({ id: randomUUID(), tenantId, orderId: id, method: 'card', status: 'succeeded', amount: total, cardLast4: '1111', createdAt: created, updatedAt: created });
  });

  const slotLoads = [
    {
      id: randomUUID(),
      tenantId,
      zone: FULL_SLOT.zone,
      date: bakuDate(addDays(now, FULL_SLOT.daysFromReset)),
      window: FULL_SLOT.window,
      reserved: RULES.slotCapacity,
      // DLV-11 counts per zone; all 20 pre-booked orders have addresses in Nəsimi (BUG-DLV-06 counts per district).
      district: 'nasimi',
    },
  ];
  // PROMO-7 / DATA-6: BAKU5 was used 99 times before the tenant was handed out — 99 rows in the usage log.
  const baku5 = promos.find((p) => p.code === 'BAKU5')!;
  const historicUses = Array.from({ length: baku5.usedCount }, (_, i) => ({
    id: randomUUID(),
    tenantId,
    promoCodeId: baku5.id,
    userId: null,
    orderId: null,
    discount: 5,
    createdAt: new Date(Date.parse('2026-11-01T10:00:00+04:00') + i * 3_600_000),
  }));

  await prisma.$transaction(
    async (tx) => {
      await wipeTenant(tx, tenantId);
      await tx.district.createMany({ data: districts });
      await tx.deliveryTariff.createMany({ data: tariffs });
      await tx.slotLoad.createMany({ data: slotLoads });
      await tx.category.createMany({ data: categories });
      await tx.seller.createMany({ data: sellers });
      await tx.product.createMany({ data: products });
      await tx.stock.createMany({ data: stocks });
      await tx.promoCode.createMany({ data: promos });
      await tx.user.createMany({ data: users });
      await tx.order.createMany({ data: orders });
      await tx.orderItem.createMany({ data: orderItems });
      await tx.orderStatusHistory.createMany({ data: statusRows });
      await tx.payment.createMany({ data: payments });
      await tx.promoRedemption.createMany({ data: historicUses });
      await tx.tenant.update({ where: { id: tenantId }, data: { resetAt: now, orderSeq: 1000 + orders.length } });
    },
    { timeout: 30_000 },
  );
  return { ms: Date.now() - started, products: products.length };
}
