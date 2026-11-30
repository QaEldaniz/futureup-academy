import { compareReleases, survivesProd, type Bug } from '@futureup/lab-bugs';
import type { FastifyInstance } from 'fastify';
import { isolatedTenant, type Session } from './helpers';

/**
 * Table-driven bug tests: every catalog bug is checked twice, in a tenant where ONLY this bug can be active
 * (all others are switched off by the teacher override, so the numbers of the catalog steps are not disturbed
 * by neighbouring bugs):
 *   - ON  — the release in which the bug was introduced, on stage: activation by the release rules (not by override);
 *   - OFF — the release where it is fixed, or prod (easy bugs do not survive prod), or an earlier release;
 *           a bug that is active everywhere (1.0+, never fixed, kept on prod) is switched off by the teacher override.
 */
export type Mode = 'on' | 'off';

export function bugOf(app: FastifyInstance, id: string): Bug {
  const b = app.bugs.catalog.bugs.find((x) => x.id === id);
  if (!b) throw new Error(`${id} is not in the catalog`);
  return b;
}

export function offPlan(app: FastifyInstance, id: string): { release: string; environment: 'stage' | 'prod'; how: string } {
  const b = bugOf(app, id);
  if (b.release.fixed) return { release: b.release.fixed, environment: 'stage', how: `fixed in ${b.release.fixed}` };
  if (compareReleases(b.release.introduced, '1.0') > 0) return { release: '1.0', environment: 'stage', how: 'before it was introduced' };
  if (!survivesProd(b, app.bugs.prodPolicy)) return { release: b.release.introduced, environment: 'prod', how: 'prod filter' };
  return { release: b.release.introduced, environment: 'stage', how: 'teacher override (active in every release)' };
}

/** Tenant for a bug test. `release` overrides the release of the ON tenant (e.g. a 1.2 bug checked on 1.2). */
export async function bugTenant(
  app: FastifyInstance,
  id: string,
  mode: Mode,
  extra: Record<string, unknown> = {},
  /** stage: never use the prod filter for OFF (prod ignores X-Test-Now, so time-based steps need stage). */
  opts: { stageOnly?: boolean } = {},
): Promise<Session> {
  const b = bugOf(app, id);
  if (mode === 'on') return isolatedTenant(app, { release: b.release.introduced, environment: 'stage', ...extra }, [id]);
  let plan = offPlan(app, id);
  if (opts.stageOnly && plan.environment === 'prod') plan = { release: b.release.introduced, environment: 'stage', how: 'teacher override (stage, time-based steps)' };
  const keep = plan.how.startsWith('teacher') ? [] : [id];
  return isolatedTenant(app, { release: plan.release, environment: plan.environment, ...extra }, keep);
}

export const MODES: Mode[] = ['on', 'off'];
