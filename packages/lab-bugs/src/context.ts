import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Request-scoped bug flags.
 *
 * The stand opens a context per HTTP request (see `openBugContext` usage in apps/lab-api) and
 * fills `active` once the tenant is known. App code then simply asks:
 *
 *   if (bug('BUG-CAT-07')) { …buggy branch… } else { …correct branch… }
 *
 * Outside a context (scripts, unit tests of pure code) every bug is off — the product behaves
 * correctly by default.
 */
export interface BugContext {
  /** Ids of bugs active for the current tenant/release/environment. */
  active: Set<string>;
  /** Ids that were actually evaluated as active during this request (for teacher diagnostics/logs). */
  hits: Set<string>;
  /** Known catalog ids; when provided, unknown ids passed to bug() are reported once. */
  known?: Set<string>;
}

const storage = new AsyncLocalStorage<BugContext>();
const warnedUnknown = new Set<string>();

export function createBugContext(active: Iterable<string> = [], known?: Iterable<string>): BugContext {
  return { active: new Set(active), hits: new Set(), known: known ? new Set(known) : undefined };
}

/** Runs `fn` inside a bug context (async-safe: everything awaited inside sees the same flags). */
export function runWithBugs<T>(ctx: BugContext | Iterable<string>, fn: () => T): T {
  const c = isContext(ctx) ? ctx : createBugContext(ctx);
  return storage.run(c, fn);
}

/** Current context or undefined. */
export function currentBugContext(): BugContext | undefined {
  return storage.getStore();
}

/** Replaces the active set of the current context (used after the tenant is resolved). */
export function setActiveBugs(active: Iterable<string>, known?: Iterable<string>): void {
  const ctx = storage.getStore();
  if (!ctx) throw new Error('setActiveBugs() called outside a bug context');
  ctx.active = new Set(active);
  if (known) ctx.known = new Set(known);
}

/** Is the bug with this id active for the current request? */
export function bug(id: string): boolean {
  const ctx = storage.getStore();
  if (!ctx) return false;
  if (ctx.known && !ctx.known.has(id) && !warnedUnknown.has(id)) {
    warnedUnknown.add(id);
    // A hook in code whose id is missing in the catalog is always off — make that visible to developers.
    console.warn(`[lab-bugs] bug('${id}') is not in the catalog — the hook stays off`);
  }
  const on = ctx.active.has(id);
  if (on) ctx.hits.add(id);
  return on;
}

function isContext(x: unknown): x is BugContext {
  return !!x && typeof x === 'object' && (x as BugContext).active instanceof Set && (x as BugContext).hits instanceof Set;
}
