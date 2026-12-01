/**
 * Reference data for the FutureMart seed, aligned with SRS v1.0 (docs/qa-lab/srs on feat/futuremart-spec):
 * districts and zones (§9.2), categories (CAT-1), promo codes (§8.3), products FM-1001…FM-1018
 * (appendix A), test accounts (§4). All names are fictional («Учебный стенд FutureUp — данные вымышленные»).
 */

export interface I18nName {
  az: string;
  ru: string;
  en: string;
}

export type Zone = 'A' | 'B' | 'C';

export interface DistrictDef extends I18nName {
  code: string;
  zone: Zone;
  distanceKm: number;
}

/** 12 rayons of Baku; zones per SRS §9.2. */
export const DISTRICTS: DistrictDef[] = [
  { code: 'nasimi', az: 'Nəsimi', ru: 'Насими', en: 'Nasimi', zone: 'A', distanceKm: 3 },
  { code: 'yasamal', az: 'Yasamal', ru: 'Ясамал', en: 'Yasamal', zone: 'A', distanceKm: 4.5 },
  { code: 'sabail', az: 'Səbail', ru: 'Сабаил', en: 'Sabail', zone: 'A', distanceKm: 2 },
  { code: 'narimanov', az: 'Nərimanov', ru: 'Нариманов', en: 'Narimanov', zone: 'A', distanceKm: 4 },
  { code: 'nizami', az: 'Nizami', ru: 'Низами', en: 'Nizami', zone: 'A', distanceKm: 8 },
  { code: 'khatai', az: 'Xətai', ru: 'Хатаи', en: 'Khatai', zone: 'B', distanceKm: 7 },
  { code: 'binagadi', az: 'Binəqədi', ru: 'Бинагади', en: 'Binagadi', zone: 'B', distanceKm: 11 },
  { code: 'surakhani', az: 'Suraxanı', ru: 'Сураханы', en: 'Surakhani', zone: 'B', distanceKm: 18 },
  { code: 'sabunchu', az: 'Sabunçu', ru: 'Сабунчу', en: 'Sabunchu', zone: 'B', distanceKm: 16 },
  { code: 'khazar', az: 'Xəzər', ru: 'Хазар', en: 'Khazar', zone: 'C', distanceKm: 30 },
  { code: 'garadagh', az: 'Qaradağ', ru: 'Гарадаг', en: 'Garadagh', zone: 'C', distanceKm: 28 },
  { code: 'pirallahi', az: 'Pirallahı', ru: 'Пираллахы', en: 'Pirallahi', zone: 'C', distanceKm: 45 },
];

/** Base courier tariff by zone, AZN (§9.2). */
export const BASE_TARIFF: Record<Zone, number> = { A: 3, B: 4, C: 6 };

/** Weight surcharge, AZN (DLV-7): upTo is inclusive. Above 30 kg courier delivery is unavailable. */
export const WEIGHT_SURCHARGE: Array<{ upToKg: number; fee: number }> = [
  { upToKg: 5, fee: 0 },
  { upToKg: 15, fee: 2 },
  { upToKg: 30, fee: 5 },
];

export interface CategoryDef extends I18nName {
  slug: string;
  icon: string;
}

/** CAT-1: 8 root categories. */
export const CATEGORIES: CategoryDef[] = [
  { slug: 'grocery', az: 'Ərzaq', ru: 'Продукты', en: 'Groceries', icon: '🍯' },
  { slug: 'home', az: 'Ev və məişət', ru: 'Дом и быт', en: 'Home', icon: '🫖' },
  { slug: 'electronics', az: 'Elektronika', ru: 'Электроника', en: 'Electronics', icon: '📱' },
  { slug: 'kids', az: 'Uşaq malları', ru: 'Детские товары', en: 'Kids', icon: '🧸' },
  { slug: 'fashion', az: 'Geyim', ru: 'Одежда', en: 'Fashion', icon: '👕' },
  { slug: 'beauty', az: 'Gözəllik', ru: 'Красота', en: 'Beauty', icon: '🧴' },
  { slug: 'sports', az: 'İdman və istirahət', ru: 'Спорт и отдых', en: 'Sports & leisure', icon: '⚽' },
  { slug: 'gifts', az: 'Hədiyyələr və kitablar', ru: 'Подарки и книги', en: 'Gifts & books', icon: '📚' },
];

export interface SellerDef {
  name: string;
  district: string;
}

/** Sellers of the appendix-A products (fixed districts). */
export const ANCHOR_SELLERS: SellerDef[] = [
  { name: 'Şirvan Çini', district: 'nasimi' },
  { name: 'Azərçay Mərkəzi', district: 'khatai' },
  { name: 'Quba Bağları', district: 'binagadi' },
  { name: 'Qəbələ Arıçılıq', district: 'narimanov' },
  { name: 'Xalça Evi', district: 'sabail' },
  { name: 'Texno Bazar', district: 'yasamal' },
  { name: 'Uşaq Dünyası', district: 'nizami' },
  { name: 'Sirab Çatdırılma', district: 'sabunchu' },
  { name: 'Lənkəran Ərzaq', district: 'surakhani' },
  { name: 'Şirniyyat Evi', district: 'khazar' },
  { name: 'Göyçay Nar', district: 'khatai' },
  { name: 'Şəki Halva Evi', district: 'nasimi' },
  { name: 'Kitab Dünyası', district: 'sabail' },
  { name: 'Tekstil Plus', district: 'garadagh' },
];

/**
 * Sellers of generated products (26 → 40 sellers in total). They never sit in Nəsimi, Xətai, Binəqədi or
 * Nərimanov, so "Ərzaq + seller district ∈ {those 4}" lists exactly the appendix-A groceries (used by BUG-CAT-07).
 */
export const GENERATED_SELLERS: SellerDef[] = [
  'Bakı Elektronika', 'Gənclik Market', 'Yasamal Moda', 'Nizami Sport', 'Lənkəran Çay Evi', 'Quba Meyvə',
  'Zaqatala Fındıq', 'Abşeron Bağ', 'Xəzər Market', '28 May Texno', 'İçərişəhər Suvenir', 'Bulvar Hədiyyə',
  'Əhmədli Oyuncaq', 'Gəncə Xalça', 'Naxçıvan Dad', 'Masallı Bal', 'Badamdar Gözəllik', 'Bayıl Optika',
  'Akademiya Kitab', 'Köhnə Şəhər Antik', 'Mərdəkan Bağ Evi', 'Buzovna Dəniz', 'Ramana Ev', 'Günəşli Texnika',
  'Bakıxanov Market', 'Şamaxı Meyvə',
].map((name, i) => ({ name, district: ['sabail', 'yasamal', 'nizami', 'sabunchu', 'surakhani', 'khazar', 'garadagh', 'pirallahi'][i % 8] }));

export interface AnchorProduct {
  sku: string;
  category: string;
  seller: string;
  name: I18nName;
  price: number;
  oldPrice: number | null;
  weightKg: number;
  stock: number;
}

/** SRS appendix A: products with fixed SKU, price, weight and stock (control examples, bug catalog steps). */
export const ANCHOR_PRODUCTS: AnchorProduct[] = [
  { sku: 'FM-1001', category: 'home', seller: 'Şirvan Çini', name: { az: 'Çay dəsti "Armudu" 6 nəfərlik', ru: 'Чайный набор «Армуду» на 6 персон', en: '"Armudu" tea set for 6' }, price: 24.9, oldPrice: null, weightKg: 1.8, stock: 12 },
  { sku: 'FM-1002', category: 'grocery', seller: 'Azərçay Mərkəzi', name: { az: 'Lənkəran çayı "Qara", 450 q', ru: 'Ленкоранский чай «Qara», 450 г', en: 'Lankaran tea "Qara", 450 g' }, price: 6.4, oldPrice: null, weightKg: 0.45, stock: 80 },
  { sku: 'FM-1003', category: 'grocery', seller: 'Quba Bağları', name: { az: 'Quba alması, 1 kq', ru: 'Кубинские яблоки, 1 кг', en: 'Guba apples, 1 kg' }, price: 2.35, oldPrice: null, weightKg: 1, stock: 200 },
  { sku: 'FM-1004', category: 'grocery', seller: 'Qəbələ Arıçılıq', name: { az: 'Qəbələ dağ balı, 1 kq', ru: 'Габалинский горный мёд, 1 кг', en: 'Gabala mountain honey, 1 kg' }, price: 18, oldPrice: 22.5, weightKg: 1.1, stock: 1 },
  { sku: 'FM-1005', category: 'home', seller: 'Xalça Evi', name: { az: 'Xalça "Qarabağ" 150×200 sm', ru: 'Ковёр «Карабах» 150×200 см', en: '"Karabakh" rug 150×200 cm' }, price: 389, oldPrice: null, weightKg: 9.5, stock: 3 },
  { sku: 'FM-1006', category: 'electronics', seller: 'Texno Bazar', name: { az: 'Elektrik samovar "Sabah" 3 l', ru: 'Электросамовар «Sabah» 3 л', en: '"Sabah" electric samovar 3 l' }, price: 64.99, oldPrice: 79.99, weightKg: 2.4, stock: 7 },
  { sku: 'FM-1007', category: 'kids', seller: 'Uşaq Dünyası', name: { az: 'Uşaq velosipedi "Cırtdan" 16 düym, qırmızı, köməkçi təkərlərlə', ru: 'Детский велосипед «Джыртдан» 16 дюймов, красный, с дополнительными колёсами', en: '"Cirtdan" kids bike 16", red, with training wheels' }, price: 129, oldPrice: null, weightKg: 11, stock: 4 },
  { sku: 'FM-1008', category: 'grocery', seller: 'Sirab Çatdırılma', name: { az: 'Su "Sirab" 19 l', ru: 'Вода «Sirab» 19 л', en: '"Sirab" water 19 l' }, price: 3.2, oldPrice: null, weightKg: 19.5, stock: 150 },
  { sku: 'FM-1009', category: 'grocery', seller: 'Lənkəran Ərzaq', name: { az: 'Düyü "Lənkəran", 5 kq', ru: 'Рис «Ленкорань», 5 кг', en: '"Lankaran" rice, 5 kg' }, price: 9.9, oldPrice: null, weightKg: 5, stock: 60 },
  { sku: 'FM-1010', category: 'grocery', seller: 'Şirniyyat Evi', name: { az: 'Şokolad "Bakı", 100 q', ru: 'Шоколад «Баку», 100 г', en: '"Baku" chocolate, 100 g' }, price: 1.15, oldPrice: null, weightKg: 0.1, stock: 300 },
  { sku: 'FM-1011', category: 'grocery', seller: 'Quba Bağları', name: { az: 'Qoz ləpəsi, 500 q', ru: 'Ядро грецкого ореха, 500 г', en: 'Walnut kernels, 500 g' }, price: 7.35, oldPrice: null, weightKg: 0.5, stock: 40 },
  { sku: 'FM-1012', category: 'grocery', seller: 'Göyçay Nar', name: { az: 'Nar şirəsi "Göyçay", 1 l', ru: 'Гранатовый сок «Гёйчай», 1 л', en: '"Goychay" pomegranate juice, 1 l' }, price: 4.85, oldPrice: null, weightKg: 1.05, stock: 90 },
  { sku: 'FM-1013', category: 'sports', seller: 'Texno Bazar', name: { az: 'Termos "Səyahət" 1 l', ru: 'Термос «Путешествие» 1 л', en: '"Travel" thermos 1 l' }, price: 20, oldPrice: null, weightKg: 0.6, stock: 15 },
  { sku: 'FM-1014', category: 'electronics', seller: 'Texno Bazar', name: { az: 'Simsiz qulaqlıq "Səs Pro"', ru: 'Беспроводные наушники «Səs Pro»', en: '"Səs Pro" wireless earbuds' }, price: 89.9, oldPrice: null, weightKg: 0.25, stock: 0 },
  { sku: 'FM-1015', category: 'grocery', seller: 'Şəki Halva Evi', name: { az: 'Şəki paxlavası, 1 kq', ru: 'Шекинская пахлава, 1 кг', en: 'Sheki baklava, 1 kg' }, price: 21, oldPrice: null, weightKg: 1, stock: 25 },
  { sku: 'FM-1016', category: 'gifts', seller: 'Kitab Dünyası', name: { az: 'Kitab "Əli və Nino" (az dilində)', ru: 'Книга «Али и Нино» (на азербайджанском)', en: 'Book "Ali and Nino" (Azerbaijani)' }, price: 9.5, oldPrice: null, weightKg: 0.4, stock: 30 },
  { sku: 'FM-1017', category: 'home', seller: 'Tekstil Plus', name: { az: 'Dəsmal dəsti, 3 əd.', ru: 'Набор полотенец, 3 шт.', en: 'Towel set, 3 pcs' }, price: 14.99, oldPrice: null, weightKg: 0.9, stock: 20 },
  { sku: 'FM-1018', category: 'home', seller: 'Şirvan Çini', name: { az: 'Çay qaşığı dəsti, 6 əd.', ru: 'Набор чайных ложек, 6 шт.', en: 'Teaspoon set, 6 pcs' }, price: 10.5, oldPrice: null, weightKg: 0.3, stock: 25 },
];

/** [az, ru, en, minPrice, maxPrice, weightKg] */
type Tpl = [string, string, string, number, number, number];

/** Templates for generated products (SKU FM-1019 …). */
export const PRODUCT_TEMPLATES: Record<string, { items: Tpl[]; variants: I18nName[] }> = {
  grocery: {
    items: [
      ['Azərçay qara çay', 'Чёрный чай Azərçay', 'Azerchay black tea', 3, 9, 0.25],
      ['Zeytun yağı', 'Оливковое масло', 'Olive oil', 9, 22, 0.55],
      ['Motal pendiri', 'Сыр мотал', 'Motal cheese', 8, 16, 0.5],
      ['Zaqatala fındığı', 'Фундук Загатала', 'Zagatala hazelnuts', 7, 18, 0.5],
      ['Dənəli qəhvə', 'Кофе в зёрнах', 'Coffee beans', 10, 35, 0.25],
      ['Şəkərbura', 'Шекербура', 'Shekerbura pastry', 6, 14, 0.5],
    ],
    variants: [
      { az: '250 q', ru: '250 г', en: '250 g' },
      { az: '500 q', ru: '500 г', en: '500 g' },
      { az: '1 kq', ru: '1 кг', en: '1 kg' },
    ],
  },
  home: {
    items: [
      ['Elektrik çaydanı', 'Электрочайник', 'Electric kettle', 25, 89, 1.3],
      ['Mis qazan', 'Медный казан', 'Copper pot', 45, 160, 3.5],
      ['Qril tava', 'Сковорода-гриль', 'Grill pan', 19, 69, 1.6],
      ['Yataq dəsti', 'Комплект постельного белья', 'Bed linen set', 29, 120, 1.8],
      ['Mikrodalğalı soba', 'Микроволновая печь', 'Microwave oven', 129, 349, 12.5],
      ['Tozsoran', 'Пылесос', 'Vacuum cleaner', 119, 499, 6.8],
    ],
    variants: [
      { az: 'klassik', ru: 'классика', en: 'classic' },
      { az: 'premium', ru: 'премиум', en: 'premium' },
      { az: 'mini', ru: 'мини', en: 'mini' },
    ],
  },
  electronics: {
    items: [
      ['Smartfon Nova X', 'Смартфон Nova X', 'Nova X smartphone', 249, 899, 0.2],
      ['Powerbank 10000 mAh', 'Повербанк 10000 мА·ч', 'Power bank 10000 mAh', 15, 45, 0.25],
      ['Smart saat', 'Умные часы', 'Smartwatch', 39, 299, 0.06],
      ['Bluetooth dinamik', 'Bluetooth-колонка', 'Bluetooth speaker', 25, 120, 0.6],
      ['USB-C kabel', 'Кабель USB-C', 'USB-C cable', 4, 15, 0.05],
      ['Noutbuk Aurora 14', 'Ноутбук Aurora 14', 'Aurora 14 laptop', 799, 1899, 1.4],
      ['Monitor 24"', 'Монитор 24"', '24" monitor', 179, 399, 4.2],
    ],
    variants: [
      { az: 'qara', ru: 'чёрный', en: 'black' },
      { az: 'ağ', ru: 'белый', en: 'white' },
      { az: 'göy', ru: 'синий', en: 'blue' },
    ],
  },
  kids: {
    items: [
      ['Oyuncaq maşın', 'Игрушечная машинка', 'Toy car', 5, 39, 0.4],
      ['Konstruktor 500 hissə', 'Конструктор 500 деталей', 'Building set 500 pcs', 29, 119, 1],
      ['Kukla Leyla', 'Кукла Лейла', 'Leyla doll', 15, 59, 0.5],
      ['Uşaq bezi', 'Подгузники', 'Diapers', 14, 39, 2.5],
      ['Rəngləmə kitabı', 'Раскраска', 'Coloring book', 2, 9, 0.2],
    ],
    variants: [
      { az: '3+ yaş', ru: '3+ лет', en: 'age 3+' },
      { az: '6+ yaş', ru: '6+ лет', en: 'age 6+' },
    ],
  },
  fashion: {
    items: [
      ['Kişi köynəyi', 'Мужская рубашка', "Men's shirt", 19, 79, 0.3],
      ['Qadın donu', 'Женское платье', "Women's dress", 29, 149, 0.4],
      ['Cins şalvar', 'Джинсы', 'Jeans', 35, 119, 0.7],
      ['İdman ayaqqabısı', 'Кроссовки', 'Sneakers', 49, 229, 1.1],
      ['Qış gödəkçəsi', 'Зимняя куртка', 'Winter jacket', 89, 349, 1.5],
      ['Yun şərf', 'Шерстяной шарф', 'Wool scarf', 12, 45, 0.2],
    ],
    variants: [
      { az: 'S', ru: 'S', en: 'S' },
      { az: 'M', ru: 'M', en: 'M' },
      { az: 'L', ru: 'L', en: 'L' },
      { az: 'XL', ru: 'XL', en: 'XL' },
    ],
  },
  beauty: {
    items: [
      ['Nar sabunu', 'Гранатовое мыло', 'Pomegranate soap', 2.5, 8, 0.12],
      ['Şampun', 'Шампунь', 'Shampoo', 5, 22, 0.45],
      ['Üz kremi', 'Крем для лица', 'Face cream', 9, 59, 0.08],
      ['Ətir', 'Парфюм', 'Perfume', 29, 249, 0.3],
      ['Diş pastası', 'Зубная паста', 'Toothpaste', 2, 9, 0.12],
    ],
    variants: [
      { az: 'standart', ru: 'стандарт', en: 'standard' },
      { az: 'böyük', ru: 'большой', en: 'large' },
      { az: 'səyahət', ru: 'дорожный', en: 'travel' },
    ],
  },
  sports: {
    items: [
      ['Futbol topu', 'Футбольный мяч', 'Football', 15, 69, 0.45],
      ['Yoqa xalçası', 'Коврик для йоги', 'Yoga mat', 12, 49, 1.2],
      ['Hantel 5 kq', 'Гантель 5 кг', 'Dumbbell 5 kg', 15, 35, 5],
      ['Dağ velosipedi', 'Горный велосипед', 'Mountain bike', 299, 999, 14.5],
      ['Çadır 3 nəfərlik', 'Палатка трёхместная', '3-person tent', 89, 259, 4.5],
    ],
    variants: [
      { az: 'yaşıl', ru: 'зелёный', en: 'green' },
      { az: 'narıncı', ru: 'оранжевый', en: 'orange' },
      { az: 'boz', ru: 'серый', en: 'grey' },
    ],
  },
  gifts: {
    items: [
      ['Azərbaycan nağılları', 'Азербайджанские сказки', 'Azerbaijani fairy tales', 6, 19, 0.5],
      ['Rus-Azərbaycan lüğəti', 'Русско-азербайджанский словарь', 'Russian-Azerbaijani dictionary', 9, 25, 0.7],
      ['Python ilə proqramlaşdırma', 'Программирование на Python', 'Programming with Python', 19, 49, 0.8],
      ['Suvenir boşqab "Bakı"', 'Сувенирная тарелка «Баку»', '"Baku" souvenir plate', 12, 39, 0.6],
      ['Hədiyyə qutusu', 'Подарочная коробка', 'Gift box', 15, 79, 1],
    ],
    variants: [
      { az: 'standart', ru: 'стандарт', en: 'standard' },
      { az: 'hədiyyə qablaşdırması', ru: 'в подарочной упаковке', en: 'gift-wrapped' },
    ],
  },
};

export interface PromoDef {
  code: string;
  type: 'percent' | 'fixed';
  value: number;
  minOrder?: number;
  maxDiscount?: number;
  firstOrderOnly?: boolean;
  usageLimit?: number;
  usedCount?: number;
  perUserLimit?: number;
  categorySlug?: string;
  excludeDiscounted?: boolean;
  /** ISO with +04:00 (Asia/Baku). */
  validFrom: string;
  validTo: string;
  isActive?: boolean;
  descriptionRu: string;
}

/** SRS §8.3 — the promo codes of the stand. Dates are absolute (Baku time); use X-Test-Now to travel. */
export const PROMO_CODES: PromoDef[] = [
  { code: 'FIRST10', type: 'percent', value: 10, minOrder: 20, maxDiscount: 15, firstOrderOnly: true, perUserLimit: 1, validFrom: '2020-01-01T00:00:00+04:00', validTo: '2099-12-31T23:59:59+04:00', descriptionRu: '−10 % на первый заказ (от 20 ₼, не больше 15 ₼)' },
  { code: 'BAKU5', type: 'fixed', value: 5, minOrder: 25, usageLimit: 100, usedCount: 99, perUserLimit: 1, validFrom: '2026-11-01T00:00:00+04:00', validTo: '2026-12-31T23:59:59+04:00', descriptionRu: '−5 ₼ при заказе от 25 ₼ (всего 100 использований)' },
  { code: 'YAY20', type: 'percent', value: 20, validFrom: '2026-06-01T00:00:00+04:00', validTo: '2026-08-31T23:59:59+04:00', descriptionRu: '−20 %, летняя акция' },
  { code: 'NOVRUZ25', type: 'percent', value: 25, maxDiscount: 30, excludeDiscounted: true, perUserLimit: 1, validFrom: '2026-11-01T00:00:00+04:00', validTo: '2027-12-31T23:59:59+04:00', descriptionRu: '−25 %, не суммируется со скидкой продавца (не больше 30 ₼)' },
  { code: 'ERZAQ3', type: 'fixed', value: 3, minOrder: 15, categorySlug: 'grocery', validFrom: '2020-01-01T00:00:00+04:00', validTo: '2099-12-31T23:59:59+04:00', descriptionRu: '−3 ₼ на «Ərzaq» от 15 ₼' },
];

/**
 * SRS §4: test accounts created in every tenant on reset — fictional stand-only credentials, not secrets.
 * Single source of truth: the seed uses them, GET /api/lab/test-accounts lists them (the LMS «Стенд FutureMart»
 * block shows that list to students), apps/lab-api/test/helpers.ts logs in with them.
 */
export const TEST_ACCOUNTS = [
  {
    key: 'aysel', email: 'aysel@futuremart.az', password: 'Aysel2026', firstName: 'Aysel', lastName: 'Məmmədova', role: 'buyer', phone: '+994503001001', birthDate: '1998-03-21',
    note: { az: 'Alıcı, sifarişi yoxdur — bütün promokodlar işləyir', ru: 'Покупатель, заказов нет — работают все промокоды', en: 'Buyer, no orders — every promo code works' },
  },
  {
    key: 'leyla', email: 'leyla@futuremart.az', password: 'Leyla2026', firstName: 'Leyla', lastName: 'Həsənova', role: 'buyer', phone: '+994553002002', birthDate: '1995-07-14',
    note: { az: 'Alıcı, iki çatdırılmış sifariş (5 və 20 gün əvvəl)', ru: 'Покупатель, два доставленных заказа (5 и 20 дней назад)', en: 'Buyer, two delivered orders (5 and 20 days ago)' },
  },
  {
    key: 'tural', email: 'tural@futuremart.az', password: 'Tural2026', firstName: 'Tural', lastName: 'Əliyev', role: 'buyer', phone: '+994703334455', birthDate: '2001-11-02',
    note: { az: 'Alıcı, sifarişi yoxdur', ru: 'Покупатель, заказов нет', en: 'Buyer, no orders' },
  },
  // SRS §4: «Texno Bazar (админ)» — seller-admin who sees every order of the tenant; «Support».
  {
    key: 'texno', email: 'texno@futuremart.az', password: 'Texno2026', firstName: 'Texno', lastName: 'Bazar', role: 'seller_admin', phone: '+994124400101', birthDate: '1990-01-01',
    note: { az: 'Satıcı-admin «Texno Bazar»: bütün sifarişlər, statuslar, qiymətlər', ru: 'Продавец-админ «Texno Bazar»: все заказы, статусы, цены', en: 'Seller admin "Texno Bazar": all orders, statuses, prices' },
  },
  {
    key: 'support', email: 'support@futuremart.az', password: 'Support2026', firstName: 'Support', lastName: 'FutureMart', role: 'support', phone: '+994124400102', birthDate: '1990-01-01',
    note: { az: 'Dəstək: ləğvetmə və geri qaytarma', ru: 'Поддержка: отмены и возвраты', en: 'Support: cancellations and refunds' },
  },
] as const;

/** Business-rule constants (SRS v1.0). */
export const RULES = {
  /** CART-7: minimum order after discount, delivery excluded. */
  minOrder: 10,
  /** DLV-8: zones A and B get base tariff 0 when items after discount ≥ 30 ₼. */
  freeDeliveryFrom: 30,
  freeDeliveryZones: ['A', 'B'] as readonly Zone[],
  /** DLV-7: courier max weight, inclusive. */
  maxWeightKg: 30,
  /** CART-2. */
  maxQuantity: 99,
  /** DLV-11: 2-hour windows (Asia/Baku). */
  slotWindows: ['10:00-12:00', '12:00-14:00', '14:00-16:00', '16:00-18:00', '18:00-20:00', '20:00-22:00'],
  /** DLV-11: today + 6 days. */
  slotDays: 6,
  /** DLV-11: a slot can be chosen ≥ 2 h before it starts. */
  slotLeadMinutes: 120,
  /** DLV-11: orders per zone and slot. */
  slotCapacity: 20,
} as const;
