import type { Bug, Catalog, Environment } from './types.js';
import { compareReleases, normalizeRelease } from './release.js';

/**
 * Which bugs survive to the prod environment (lab.futureup.az).
 *
 * Default rule (PLAN §2.2 "prod = fewer bugs"): easy bugs (1–2★) are "caught by QA before release",
 * so prod keeps only
 *   - bugs explicitly flagged `prod: true` in the catalog, and
 *   - bugs with difficulty ≥ `minDifficulty` (default 3: DevTools/API/SQL, races, module combos),
 * minus bugs explicitly flagged `prod: false`.
 */
export interface ProdPolicy {
  /** Bugs with difficulty ≥ this value stay on prod. Default 3. Use 6 to keep only flagged bugs. */
  minDifficulty: number;
  /** Honour `prod: true` flags. Default true. */
  includeFlagged: boolean;
}

export const DEFAULT_PROD_POLICY: ProdPolicy = { minDifficulty: 3, includeFlagged: true };

/** Per-tenant manual switches (teacher demo, a bug that misbehaves in class, team projects). */
export interface TenantOverrides {
  /** Always on for this tenant (if the id exists in the catalog), regardless of release/environment. */
  enable?: string[];
  /** Always off for this tenant. Wins over `enable`. */
  disable?: string[];
}

export interface ActivationInput {
  release: string;
  environment: Environment;
  tenantOverrides?: TenantOverrides | null;
  prodPolicy?: Partial<ProdPolicy>;
}

/** introduced ≤ release < fixed (fixed = null → never fixed). */
export function isInRelease(bug: Bug, release: string): boolean {
  const r = normalizeRelease(release);
  if (compareReleases(bug.release.introduced, r) > 0) return false;
  if (bug.release.fixed !== null && compareReleases(r, bug.release.fixed) >= 0) return false;
  return true;
}

export function survivesProd(bug: Bug, policy: ProdPolicy = DEFAULT_PROD_POLICY): boolean {
  if (bug.prod === false) return false;
  if (bug.prod === true && policy.includeFlagged) return true;
  return bug.difficulty >= policy.minDifficulty;
}

/** Bugs active for a tenant: release window, then the prod filter, then tenant overrides. */
export function activeBugs(catalog: Catalog, input: ActivationInput): Bug[] {
  const policy: ProdPolicy = { ...DEFAULT_PROD_POLICY, ...(input.prodPolicy ?? {}) };
  const enable = new Set(input.tenantOverrides?.enable ?? []);
  const disable = new Set(input.tenantOverrides?.disable ?? []);
  return catalog.bugs.filter((bug) => {
    if (disable.has(bug.id)) return false;
    if (enable.has(bug.id)) return true;
    if (!isInRelease(bug, input.release)) return false;
    if (input.environment === 'prod' && !survivesProd(bug, policy)) return false;
    return true;
  });
}

export function activeBugIds(catalog: Catalog, input: ActivationInput): Set<string> {
  return new Set(activeBugs(catalog, input).map((b) => b.id));
}

/** Reads a prod policy from env-like values (LAB_PROD_MIN_DIFFICULTY, LAB_PROD_INCLUDE_FLAGGED). */
export function prodPolicyFromEnv(env: Record<string, string | undefined> = process.env): ProdPolicy {
  const min = Number(env.LAB_PROD_MIN_DIFFICULTY);
  return {
    minDifficulty: Number.isFinite(min) && min > 0 ? min : DEFAULT_PROD_POLICY.minDifficulty,
    includeFlagged: env.LAB_PROD_INCLUDE_FLAGGED ? env.LAB_PROD_INCLUDE_FLAGGED !== 'false' : true,
  };
}
