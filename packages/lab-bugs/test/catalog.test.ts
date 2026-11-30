import { describe, expect, it } from 'vitest';
import {
  activeBugs,
  buildCatalog,
  bug,
  CatalogError,
  compareReleases,
  createBugContext,
  currentBugContext,
  loadCatalog,
  normalizeBugId,
  resolveCatalogPath,
  runWithBugs,
  SAMPLE_CATALOG_PATH,
  setActiveBugs,
} from '../src/index.js';

const sample = loadCatalog(SAMPLE_CATALOG_PATH);
const ids = (bugs: { id: string }[]) => bugs.map((b) => b.id).sort();

/** Minimal valid bug for inline fixtures. */
function b(id: string, introduced: string, fixed: string | null, difficulty: number, extra: Record<string, unknown> = {}) {
  return { id, module: 'M3', title: id, release: { introduced, fixed }, severity: 'Major', priority: 'High', difficulty, ...extra };
}

// Activation fixture: covers release windows, fixed bugs and the prod filter.
const fixture = buildCatalog([
  b('BUG-CAT-02', '1.0', null, 1, { prod: true }),
  b('BUG-CAT-07', '1.1', null, 2),
  b('BUG-CART-07', '1.1', '1.4', 3),
  b('BUG-DLV-01', '1.0', '1.2', 2),
  b('BUG-ORD-04', '1.2', null, 3),
]);

describe('catalog loading', () => {
  it('loads the sample catalog (format of the course catalog) with all fields', () => {
    expect(ids(sample.bugs)).toEqual(['BUG-CART-05', 'BUG-CART-07', 'BUG-CAT-02', 'BUG-CAT-07', 'BUG-ORD-01']);
    const cart = sample.byId.get('BUG-CART-07')!;
    expect(cart).toMatchObject({ module: 'M3', category: 'business', release: { introduced: '1.1', fixed: null }, difficulty: 2 });
    expect(cart.lessons).toEqual(['1.23', '1.32', '1.33', '2.14']);
    expect(cart.requirement).toEqual(['PROMO-5']);
    expect(cart.not_a_bug_lookalikes.length).toBeGreaterThan(0);
  });

  it('normalises legacy ids without the BUG- prefix, coerces numbers and "v" prefixes', () => {
    const c = buildCatalog([
      { id: 'cart-07', module: 'M3', title: 't', release: { introduced: 'v1.0', fixed: 1.2 }, severity: 'Minor', priority: 'Low', difficulty: '2', keywords: 'one', lessons: ['1.10'] },
    ]);
    expect(c.bugs[0].id).toBe('BUG-CART-07');
    expect(c.bugs[0].release).toEqual({ introduced: '1.0', fixed: '1.2' });
    expect(c.bugs[0].difficulty).toBe(2);
    expect(c.bugs[0].keywords).toEqual(['one']);
    expect(c.bugs[0].lessons).toEqual(['1.10']);
    expect(normalizeBugId('BUG-ord-01')).toBe('BUG-ORD-01');
  });

  it('reports every invalid entry with its id', () => {
    try {
      buildCatalog({
        bugs: [
          b('BUG-ACC-01', '1.2', '1.1', 1),
          b('BUG-ACC-02', '1.0', null, 9),
          b('BUG-ACC-02', '1.0', null, 1),
          b('BUG-ACC-02', '1.0', null, 1),
          b('BUG-XYZ-01', '1.0', null, 1),
          b('BUG-ACC-03', '1.0', null, 1, { category: 'cosmetic' }),
        ],
      });
      expect.fail('should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(CatalogError);
      const issues = (e as CatalogError).issues.join('\n');
      expect(issues).toMatch(/BUG-ACC-01: release.fixed/);
      expect(issues).toMatch(/BUG-ACC-02: difficulty/);
      expect(issues).toMatch(/BUG-ACC-02: duplicate id/);
      expect(issues).toMatch(/BUG-XYZ-01: id — id must look like BUG-CART-07/);
      expect(issues).toMatch(/BUG-ACC-03: category/);
    }
  });

  it('prefers an explicit catalog path', () => {
    expect(resolveCatalogPath('/tmp/x.yaml')).toBe('/tmp/x.yaml');
    expect(resolveCatalogPath()).toMatch(/catalog(\.sample)?\.yaml$/);
  });
});

describe('releases', () => {
  it('compares numerically, segment by segment', () => {
    expect(compareReleases('1.2', '1.10')).toBeLessThan(0);
    expect(compareReleases('v2.0', '1.9')).toBeGreaterThan(0);
    expect(compareReleases('1.1', '1.1.0')).toBe(0);
  });
});

describe('activeBugs', () => {
  it('activates by release window introduced <= release < fixed (stage)', () => {
    expect(ids(activeBugs(fixture, { release: '1.0', environment: 'stage' }))).toEqual(['BUG-CAT-02', 'BUG-DLV-01']);
    expect(ids(activeBugs(fixture, { release: '1.1', environment: 'stage' }))).toEqual(['BUG-CART-07', 'BUG-CAT-02', 'BUG-CAT-07', 'BUG-DLV-01']);
    // DLV-01 fixed in 1.2, ORD-04 introduced in 1.2
    expect(ids(activeBugs(fixture, { release: '1.2', environment: 'stage' }))).toEqual(['BUG-CART-07', 'BUG-CAT-02', 'BUG-CAT-07', 'BUG-ORD-04']);
    // CART-07 fixed in 1.4
    expect(ids(activeBugs(fixture, { release: '1.4', environment: 'stage' }))).toEqual(['BUG-CAT-02', 'BUG-CAT-07', 'BUG-ORD-04']);
  });

  it('sample catalog: 1.0 has 4 bugs, 1.1 adds BUG-CART-07; none of them survive prod (all < 3★)', () => {
    expect(activeBugs(sample, { release: '1.0', environment: 'stage' })).toHaveLength(4);
    expect(ids(activeBugs(sample, { release: '1.1', environment: 'stage' }))).toContain('BUG-CART-07');
    expect(activeBugs(sample, { release: '1.2', environment: 'prod' })).toEqual([]);
  });

  it('prod keeps only prod:true or difficulty >= 3', () => {
    expect(ids(activeBugs(fixture, { release: '1.0', environment: 'prod' }))).toEqual(['BUG-CAT-02']);
    expect(ids(activeBugs(fixture, { release: '1.2', environment: 'prod' }))).toEqual(['BUG-CART-07', 'BUG-CAT-02', 'BUG-ORD-04']);
  });

  it('prod policy is configurable', () => {
    expect(ids(activeBugs(fixture, { release: '1.2', environment: 'prod', prodPolicy: { minDifficulty: 6 } }))).toEqual(['BUG-CAT-02']);
    expect(ids(activeBugs(fixture, { release: '1.2', environment: 'prod', prodPolicy: { minDifficulty: 6, includeFlagged: false } }))).toEqual([]);
    expect(ids(activeBugs(fixture, { release: '1.1', environment: 'prod', prodPolicy: { minDifficulty: 2 } }))).toEqual([
      'BUG-CART-07',
      'BUG-CAT-02',
      'BUG-CAT-07',
      'BUG-DLV-01',
    ]);
  });

  it('applies tenant overrides (disable wins over enable)', () => {
    const r = activeBugs(fixture, {
      release: '1.0',
      environment: 'stage',
      tenantOverrides: { enable: ['BUG-ORD-04', 'BUG-CAT-07'], disable: ['BUG-CAT-02', 'BUG-CAT-07'] },
    });
    expect(ids(r)).toEqual(['BUG-DLV-01', 'BUG-ORD-04']);
  });
});

describe('bug() request context', () => {
  it('is off outside a context', () => {
    expect(bug('BUG-CART-07')).toBe(false);
    expect(currentBugContext()).toBeUndefined();
  });

  it('is scoped per async context and records hits', async () => {
    const ctxA = createBugContext(['BUG-CART-07']);
    const ctxB = createBugContext([]);
    const [a, bb] = await Promise.all([
      runWithBugs(ctxA, async () => {
        await new Promise((r) => setTimeout(r, 5));
        return bug('BUG-CART-07');
      }),
      runWithBugs(ctxB, async () => {
        await new Promise((r) => setTimeout(r, 1));
        return bug('BUG-CART-07');
      }),
    ]);
    expect(a).toBe(true);
    expect(bb).toBe(false);
    expect([...ctxA.hits]).toEqual(['BUG-CART-07']);
    expect(ctxB.hits.size).toBe(0);
  });

  it('setActiveBugs fills a context opened before the tenant was known', async () => {
    await runWithBugs([], async () => {
      expect(bug('BUG-ORD-01')).toBe(false);
      setActiveBugs(['BUG-ORD-01']);
      await Promise.resolve();
      expect(bug('BUG-ORD-01')).toBe(true);
    });
  });
});
