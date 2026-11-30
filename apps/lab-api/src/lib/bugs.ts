import {
  activeBugIds,
  loadCatalog,
  prodPolicyFromEnv,
  resolveCatalogPath,
  type Catalog,
  type Environment,
  type ProdPolicy,
  type TenantOverrides,
} from '@futureup/lab-bugs';

/** Releases the stand knows about (tenant setting). Extend when a new release ships. */
export const SUPPORTED_RELEASES = ['1.0', '1.1', '1.2'] as const;

export interface BugEngine {
  catalog: Catalog;
  knownIds: Set<string>;
  prodPolicy: ProdPolicy;
  activeFor(input: { release: string; environment: Environment; overrides?: TenantOverrides | null }): Set<string>;
}

export function createBugEngine(catalogPath?: string | null): BugEngine {
  const catalog = loadCatalog(resolveCatalogPath(catalogPath));
  const prodPolicy = prodPolicyFromEnv();
  const knownIds = new Set(catalog.bugs.map((b) => b.id));
  return {
    catalog,
    knownIds,
    prodPolicy,
    activeFor({ release, environment, overrides }) {
      return activeBugIds(catalog, { release, environment, tenantOverrides: overrides ?? undefined, prodPolicy });
    },
  };
}

export function parseOverrides(raw: unknown): TenantOverrides | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined);
  return { enable: list(o.enable), disable: list(o.disable) };
}
