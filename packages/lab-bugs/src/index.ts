export * from './types.js';
export { normalizeRelease, compareReleases } from './release.js';
export { loadCatalog, buildCatalog, resolveCatalogPath, normalizeBugId, BUG_ID_RE, CatalogError, PACKAGE_DIR, SAMPLE_CATALOG_PATH } from './catalog.js';
export {
  activeBugs,
  activeBugIds,
  isInRelease,
  survivesProd,
  prodPolicyFromEnv,
  DEFAULT_PROD_POLICY,
  type ProdPolicy,
  type TenantOverrides,
  type ActivationInput,
} from './activation.js';
export {
  bug,
  runWithBugs,
  createBugContext,
  currentBugContext,
  setActiveBugs,
  type BugContext,
} from './context.js';
export { matchReport, type BugReportInput, type MatchResult, type MatchOptions, type MatchCandidate, type Verdict } from './matcher.js';
export { reportQuality, type QualityReportInput, type QualityResult, type QualityCriterion, type QualityCriterionId } from './quality.js';
export { analyze, fold, stem } from './text.js';
