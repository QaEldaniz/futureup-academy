import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { BUG_CATEGORIES, type Bug, type Catalog } from './types.js';
import { compareReleases, normalizeRelease } from './release.js';

/** Bug ids: BUG-<module prefix>-<2–3 digits>. They never collide with SRS requirement ids (CART-7). */
export const BUG_ID_RE = /^BUG-(ACC|CAT|CART|PROMO|DLV|ORD|API|LOG|DB)-\d{2,3}$/;

/** "cart-07" / "CART-07" (legacy, without prefix) → "BUG-CART-07"; already prefixed ids are upper-cased only. */
export function normalizeBugId(id: string): string {
  const s = String(id).trim().toUpperCase();
  return s.startsWith('BUG-') ? s : `BUG-${s}`;
}

const stringList = z
  .union([z.array(z.union([z.string(), z.number()])), z.string(), z.number()])
  .optional()
  .transform((v) => {
    if (v === undefined || v === null) return [] as string[];
    const arr = Array.isArray(v) ? v : [v];
    return arr.map((x) => String(x).trim()).filter(Boolean);
  });

const releaseValue = z.union([z.string(), z.number()]).transform((v) => normalizeRelease(String(v)));

const bugSchema = z
  .object({
    id: z
      .string()
      .transform(normalizeBugId)
      .pipe(z.string().regex(BUG_ID_RE, 'id must look like BUG-CART-07 (prefix ACC|CAT|CART|PROMO|DLV|ORD|API|LOG|DB)')),
    category: z.enum(BUG_CATEGORIES).optional(),
    module: z.union([z.string(), z.number()]).transform(String),
    title: z.string().min(1),
    requirement: stringList,
    release: z.object({
      introduced: releaseValue,
      fixed: z.union([releaseValue, z.null()]).optional().transform((v) => v ?? null),
    }),
    severity: z.string().min(1),
    priority: z.string().min(1),
    difficulty: z.coerce.number().int().min(1).max(5),
    techniques: stringList,
    found_by: stringList,
    // Lesson numbers as strings: "1.9", "1.10" (numbers would turn 1.10 into 1.1).
    lessons: stringList,
    steps: stringList,
    expected: z.string().default(''),
    actual: z.string().default(''),
    keywords: stringList,
    not_a_bug_lookalikes: stringList,
    implementation_hint: z.string().default(''),
    teacher_note: z.string().default(''),
    prod: z.boolean().optional(),
  })
  .passthrough();

export class CatalogError extends Error {
  constructor(message: string, public readonly issues: string[] = []) {
    super(issues.length ? `${message}:\n  - ${issues.join('\n  - ')}` : message);
    this.name = 'CatalogError';
  }
}

/**
 * Validates raw catalog data (already parsed from YAML/JSON).
 * Accepts either a top-level list of bugs or an object `{ version?, bugs: [...] }`.
 */
export function buildCatalog(raw: unknown, source?: string): Catalog {
  let version: string | undefined;
  let list: unknown;
  if (Array.isArray(raw)) list = raw;
  else if (raw && typeof raw === 'object' && Array.isArray((raw as { bugs?: unknown }).bugs)) {
    list = (raw as { bugs: unknown[] }).bugs;
    const v = (raw as { version?: unknown }).version;
    if (v !== undefined) version = String(v);
  } else {
    throw new CatalogError(`Catalog ${source ?? ''} must be a list of bugs or an object with a "bugs" list`);
  }

  const issues: string[] = [];
  const bugs: Bug[] = [];
  const byId = new Map<string, Bug>();
  (list as unknown[]).forEach((item, i) => {
    const parsed = bugSchema.safeParse(item);
    const label = (item && typeof item === 'object' && 'id' in item ? String((item as { id: unknown }).id) : `#${i}`);
    if (!parsed.success) {
      for (const iss of parsed.error.issues) issues.push(`${label}: ${iss.path.join('.') || '(root)'} — ${iss.message}`);
      return;
    }
    const bug = parsed.data as unknown as Bug;
    if (byId.has(bug.id)) {
      issues.push(`${bug.id}: duplicate id`);
      return;
    }
    if (bug.release.fixed !== null && compareReleases(bug.release.fixed, bug.release.introduced) <= 0) {
      issues.push(`${bug.id}: release.fixed (${bug.release.fixed}) must be greater than release.introduced (${bug.release.introduced})`);
      return;
    }
    byId.set(bug.id, bug);
    bugs.push(bug);
  });
  if (issues.length) throw new CatalogError(`Invalid bug catalog${source ? ` ${source}` : ''}`, issues);
  return { version, bugs, byId, source };
}

/** Loads and validates a catalog from a YAML (or JSON) file. Throws CatalogError on invalid data. */
export function loadCatalog(filePath: string): Catalog {
  const abs = path.resolve(filePath);
  const text = fs.readFileSync(abs, 'utf8');
  const raw = abs.endsWith('.json') ? JSON.parse(text) : parseYaml(text);
  return buildCatalog(raw, abs);
}

/** Directory of this package (works from both src/ via tsx and dist/). */
export const PACKAGE_DIR = path.resolve(__dirname, '..');

/**
 * Picks the catalog file to load:
 * 1. explicit path (e.g. env LAB_BUGS_CATALOG);
 * 2. packages/lab-bugs/catalog.yaml (the real catalog, written by the course team);
 * 3. packages/lab-bugs/catalog.sample.yaml (5 sample bugs, used by tests and early dev).
 */
export function resolveCatalogPath(explicit?: string | null): string {
  if (explicit) return path.resolve(explicit);
  const real = path.join(PACKAGE_DIR, 'catalog.yaml');
  if (fs.existsSync(real)) return real;
  return path.join(PACKAGE_DIR, 'catalog.sample.yaml');
}

export const SAMPLE_CATALOG_PATH = path.join(PACKAGE_DIR, 'catalog.sample.yaml');
