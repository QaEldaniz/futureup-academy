/**
 * Language-agnostic text normalisation for ru / az / en bug reports.
 *
 * Deterministic and dependency-free on purpose: the same report always gets the same verdict,
 * and the teacher can explain why.
 */

/** Azerbaijani/Turkish letters that NFKD does not decompose, plus Russian ё. */
const FOLD_MAP: Record<string, string> = { 'ə': 'e', 'ı': 'i', 'ё': 'е' };

/**
 * Lower-cases and folds diacritics: ə→e, ı→i, ö→o, ü→u, ğ→g, ş→s, ç→c, İ→i, ё→е.
 * (й also folds to и — harmless, it is applied to both sides of every comparison.)
 */
export function fold(text: string): string {
  return text
    .toLowerCase()
    .replace(/[əıё]/g, (c) => FOLD_MAP[c] ?? c)
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '');
}

const NEGATIONS = new Set(['не', 'нет', 'ни', 'нельзя', 'not', 'no', 'never', 'cannot', 'cant', 'dont', 'doesnt', 'isnt', 'deyil', 'yox', 'heç', 'hec']);
export const NEG = '¬';

const STOPWORDS = new Set(
  [
    // ru
    'и', 'в', 'во', 'на', 'с', 'со', 'к', 'ко', 'по', 'за', 'из', 'от', 'до', 'у', 'о', 'об', 'а', 'но', 'или', 'что', 'это',
    'как', 'то', 'же', 'ли', 'бы', 'так', 'при', 'для', 'после', 'если', 'когда', 'его', 'ее', 'их', 'он', 'она', 'они',
    'я', 'мы', 'вы', 'был', 'была', 'было', 'были', 'есть', 'быть', 'все', 'всё', 'уже', 'еще', 'ещё', 'там', 'тут', 'вместо',
    'который', 'которая', 'которое', 'этот', 'эта', 'эти', 'также', 'тоже', 'чтобы', 'над', 'под', 'через', 'между',
    // en
    'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'at', 'for', 'with', 'is', 'are', 'was', 'were', 'be', 'been',
    'it', 'its', 'this', 'that', 'these', 'those', 'by', 'from', 'as', 'after', 'when', 'if', 'then', 'than', 'instead',
    'i', 'we', 'you', 'he', 'she', 'they', 'my', 'our', 'your', 'has', 'have', 'had', 'do', 'does', 'did', 'into', 'still',
    // az
    've', 'və', 'ile', 'ilə', 'bu', 'o', 'bir', 'da', 'də', 'de', 'ki', 'üçün', 'ucun', 'sonra', 'əgər', 'eger', 'zaman', 'kimi',
    'amma', 'ya', 'yaxud', 'mən', 'men', 'biz', 'siz', 'onlar', 'olan', 'olur', 'var', 'artıq', 'artiq', 'hələ', 'hele', 'yerinə', 'yerine',
  ].map(fold),
);

const SUFFIXES_CYR = [
  'иями', 'ями', 'ами', 'ыми', 'ими', 'ого', 'его', 'ому', 'ему', 'ется', 'ается', 'ются', 'ться', 'тся', 'ость', 'ости',
  'ая', 'яя', 'ое', 'ее', 'ые', 'ие', 'ый', 'ий', 'ой', 'ей', 'ом', 'ем', 'ам', 'ям', 'ах', 'ях', 'ую', 'юю', 'ов', 'ев',
  'ия', 'ию', 'ии', 'ет', 'ют', 'ит', 'ят', 'ла', 'ли', 'ло', 'ть', 'ал', 'ил', 'ь', 'ы', 'и', 'а', 'я', 'о', 'е', 'у', 'ю',
]
  .map(fold)
  .sort((a, b) => b.length - a.length);

const SUFFIXES_LAT = [
  // az (folded)
  'lardan', 'lerden', 'larin', 'lerin', 'lari', 'leri', 'lar', 'ler', 'dan', 'den', 'nin', 'nun', 'dir', 'dur', 'mir', 'mur',
  'masi', 'mesi', 'mayib', 'meyib', 'ib', 'ub', 'in', 'un', 'da', 'ya', 'ye', 'ni', 'nu', 'si', 'su',
  // en
  'ations', 'ation', 'ings', 'ing', 'ied', 'ies', 'ed', 'es', 'ly', 's',
]
  .map(fold)
  .sort((a, b) => b.length - a.length);

/** Stemming-lite: strip one longest known suffix (keep ≥ 3 letters), then cap to 6 letters. */
export function stem(word: string): string {
  const isCyr = /[а-я]/.test(word);
  const list = isCyr ? SUFFIXES_CYR : SUFFIXES_LAT;
  let w = word;
  for (const suf of list) {
    if (w.length - suf.length >= 3 && w.endsWith(suf)) {
      w = w.slice(0, -suf.length);
      break;
    }
  }
  return w.slice(0, 6);
}

/** Canonical number: "10,50" → "10.5", "030" → "30". */
export function canonicalNumber(raw: string): string {
  const n = Number(raw.replace(',', '.'));
  if (!Number.isFinite(n)) return raw;
  return String(Math.round(n * 100) / 100);
}

export interface Analyzed {
  /** Stemmed content tokens (no stopwords, no numbers). */
  words: Set<string>;
  /** Strong signals: `num:30`, `num:10.5`, `promo:FIRST10`, `code:500`, `cur:azn`. */
  strong: Set<string>;
  /** Content tokens + strong tokens + negation marker (for phrase matching). */
  all: Set<string>;
}

const REF_RE = /\b(?:BUG-)?[A-Za-z]{2,6}-\d{1,3}\b/g;
const PROMO_RE = /\b([a-zA-ZəıöüğşçƏİÖÜĞŞÇ]{3,}\d{1,4})\b/g;
const NUMBER_RE = /(?<![\p{L}\d])(\d+(?:[.,]\d+)?)(?![\p{L}\d])/gu;
const CURRENCY_RE = /₼|\bazn\b|манат\w*|\bmanat\w*/giu;

/** Splits a text into word stems and strong signals. */
export function analyze(text: string | undefined | null): Analyzed {
  const words = new Set<string>();
  const strong = new Set<string>();
  const all = new Set<string>();
  if (!text) return { words, strong, all };

  // Requirement / message references (CAT-5, ORD-4, MSG-26) are not test values: drop them.
  const clean = text.replace(REF_RE, ' ');
  for (const m of clean.matchAll(PROMO_RE)) strong.add(`promo:${fold(m[1]).toUpperCase()}`);
  let rest = clean.replace(PROMO_RE, ' ');
  if (/₼|\bazn\b|манат|\bmanat/iu.test(rest)) strong.add('cur:azn');
  rest = rest.replace(CURRENCY_RE, ' ');
  for (const m of rest.matchAll(NUMBER_RE)) strong.add(`num:${canonicalNumber(m[1])}`);
  rest = rest.replace(NUMBER_RE, ' ');

  const folded = fold(rest).replace(/[’'`]/g, '');
  for (const raw of folded.split(/[^\p{L}]+/u)) {
    if (!raw) continue;
    if (NEGATIONS.has(raw) || raw.endsWith("n't")) {
      all.add(NEG);
      continue;
    }
    if (raw.length < 2 || STOPWORDS.has(raw)) continue;
    const s = stem(raw);
    words.add(s);
    all.add(s);
  }
  // Azerbaijani negative verb forms: işləmir, getmir, olmur, gəlmir → "-mir/-mur/-mayıb" (folded)
  if (/\p{L}(mir|mur|mayib|meyib|madi|medi)\b/u.test(fold(rest))) all.add(NEG);
  for (const s of strong) all.add(s);
  return { words, strong, all };
}

export function joinText(parts: Array<string | string[] | undefined | null>): string {
  return parts
    .flatMap((p) => (Array.isArray(p) ? p : [p]))
    .filter((p): p is string => typeof p === 'string' && p.length > 0)
    .join('\n');
}
