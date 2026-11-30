/**
 * Types of the FutureMart bug catalog (packages/lab-bugs/catalog.yaml).
 *
 * Field names deliberately mirror the YAML (snake_case), so the catalog authors, the stand
 * and the LMS grader all speak about the same keys.
 */

export type Severity = 'Blocker' | 'Critical' | 'Major' | 'Minor' | 'Trivial';
export type Priority = 'Highest' | 'High' | 'Medium' | 'Low' | 'Lowest';
export type Environment = 'stage' | 'prod';

/** Bug type for statistics (PLAN §3.2). */
export const BUG_CATEGORIES = ['validation', 'business', 'state', 'ui', 'incident', 'api', 'db', 'logs'] as const;
export type BugCategory = (typeof BUG_CATEGORIES)[number];

export interface BugRelease {
  /** Release in which the bug appears, e.g. "1.1". */
  introduced: string;
  /** Release in which the bug is fixed (exclusive bound), or null when it is never fixed. */
  fixed: string | null;
}

export interface Bug {
  /** Stable id used in code: `bug('BUG-CART-07')`. Pattern BUG-(ACC|CAT|CART|PROMO|DLV|ORD|API|LOG|DB)-NN. */
  id: string;
  /** Module, e.g. "M3" or "M3 Корзина". The leading "M<n>" is used as the module key. */
  module: string;
  /** Optional bug type: validation | business | state | ui | incident | api | db | logs. */
  category?: BugCategory;
  /** Reference ("etalon") bug-report title. */
  title: string;
  /** Requirement ids the bug violates, e.g. ["REQ-CART-4"]. */
  requirement: string[];
  release: BugRelease;
  severity: Severity | string;
  priority: Priority | string;
  /** 1★ visible on screen … 5★ only strong students (PLAN §3.2). */
  difficulty: 1 | 2 | 3 | 4 | 5;
  /** Test-design techniques that lead to the bug: decision-table, boundary-values, … */
  techniques: string[];
  /** How it can be found: UI, API, DB, LOGS, MOBILE … */
  found_by: string[];
  /** Course lessons where the bug is used: "1.9", "1.30", "2.10". */
  lessons: string[];
  /** Reference steps to reproduce. */
  steps: string[];
  expected: string;
  actual: string;
  /** Words / phrases (any of az/ru/en) used by the deterministic matcher. */
  keywords: string[];
  /** Descriptions of correct behaviour students often mistake for this bug (→ verdict not_a_bug). */
  not_a_bug_lookalikes: string[];
  /** Where/how the bug is implemented in code (for developers). */
  implementation_hint: string;
  /** How to show it in class (teacher only). */
  teacher_note: string;
  /**
   * Optional explicit prod flag. true → the bug also lives on the prod environment;
   * false → never on prod, whatever its difficulty. Undefined → decided by the prod policy.
   */
  prod?: boolean;
}

export interface Catalog {
  /** Catalog schema version (optional `version:` key in the YAML). */
  version?: string;
  bugs: Bug[];
  /** Bugs by id. */
  byId: Map<string, Bug>;
  /** Absolute path the catalog was loaded from (undefined when built from an object). */
  source?: string;
}
