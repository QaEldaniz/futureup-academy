import type { Bug, Catalog } from './types.js';
import { analyze, joinText, NEG, type Analyzed } from './text.js';

/** A student's bug report as submitted in the LMS / stand form. */
export interface BugReportInput {
  title: string;
  steps: string | string[];
  expected: string;
  actual: string;
  /** Optional module hint chosen by the student: "M3", "M3 Корзина", "CART" … */
  module?: string | null;
}

export type Verdict = 'found' | 'duplicate' | 'not_a_bug' | 'unknown';

export interface MatchCandidate {
  bugId: string;
  score: number;
}

export interface MatchResult {
  verdict: Verdict;
  /** Matched bug (found / duplicate); for not_a_bug — the bug whose look-alike matched. */
  bugId?: string;
  /** 0..1, score of the best candidate (or look-alike similarity for not_a_bug). */
  score: number;
  /** Human-readable explanation in Russian (shown to the teacher; parts of it to the student). */
  reasons: string[];
  /** Top candidates for the teacher's manual review. */
  candidates: MatchCandidate[];
}

export interface MatchOptions {
  /** Bugs active for the student's tenant (release + environment). Only these can be "found". */
  activeIds: Iterable<string>;
  /** Bugs the student has already been credited for → verdict duplicate. */
  alreadyFoundIds?: Iterable<string>;
  /** Minimum score for a confident match. Default 0.45. */
  threshold?: number;
  /** Two candidates closer than this are ambiguous → unknown (teacher decides). Default 0.05. */
  ambiguityMargin?: number;
  /** Look-alike similarity at which the report is "expected behaviour" regardless of bug score. Default 0.75. */
  lookalikeStrong?: number;
  /** Look-alike similarity that wins when no bug passes the threshold. Default 0.6. */
  lookalikeWeak?: number;
}

interface BugProfile {
  bug: Bug;
  moduleKeys: string[];
  keywords: Analyzed[];
  text: Analyzed;
  title: Analyzed;
  strong: Set<string>;
  lookalikes: Analyzed[];
}

const profileCache = new WeakMap<Catalog, BugProfile[]>();

function isStrong(t: string): boolean {
  return t.startsWith('num:') || t.startsWith('promo:');
}

/** "M3 Корзина" → ["m3"]; the id prefix (BUG-CART-07 → "cart") is always a key too. */
function moduleKeys(bug: Bug): string[] {
  const keys = new Set<string>();
  const m = /\bM(\d{1,2})\b/i.exec(bug.module);
  if (m) keys.add(`m${Number(m[1])}`);
  // BUG-CART-07 → "cart"
  const parts = bug.id.split('-');
  keys.add((parts[0] === 'BUG' ? parts[1] : parts[0]).toLowerCase());
  return [...keys];
}

function reportModuleKey(module: string | null | undefined): string | null {
  if (!module) return null;
  const m = /\bM(\d{1,2})\b/i.exec(module);
  if (m) return `m${Number(m[1])}`;
  const word = /^[A-Za-z]+/.exec(module.trim());
  return word ? word[0].toLowerCase() : null;
}

function profiles(catalog: Catalog): BugProfile[] {
  let cached = profileCache.get(catalog);
  if (cached) return cached;
  cached = catalog.bugs.map((bug) => {
    const salient = analyze(joinText([bug.title, bug.expected, bug.actual, bug.keywords]));
    const text = analyze(joinText([bug.title, bug.steps, bug.expected, bug.actual, bug.keywords]));
    return {
      bug,
      moduleKeys: moduleKeys(bug),
      keywords: bug.keywords.map((k) => analyze(k)).filter((a) => a.all.size > 0),
      text,
      title: analyze(bug.title),
      strong: new Set([...salient.strong].filter(isStrong)),
      lookalikes: bug.not_a_bug_lookalikes.map((l) => analyze(l)).filter((a) => a.all.size >= 2),
    };
  });
  profileCache.set(catalog, cached);
  return cached;
}

function phraseCoverage(phrase: Analyzed, report: Analyzed): number {
  if (!phrase.all.size) return 0;
  let hit = 0;
  for (const t of phrase.all) if (report.all.has(t)) hit++;
  return hit / phrase.all.size;
}

interface Scored {
  profile: BugProfile;
  score: number;
  matchedKeywords: number;
  matchedStrong: string[];
  overlap: number;
  moduleMatch: boolean | null;
}

function scoreBug(p: BugProfile, report: Analyzed, moduleKey: string | null): Scored {
  // 1. Keywords: a keyword counts fully when all its tokens are present, half when ≥ 2/3 are.
  let matchedKeywords = 0;
  for (const kw of p.keywords) {
    const cov = phraseCoverage(kw, report);
    if (cov >= 0.999) matchedKeywords += 1;
    else if (cov >= 0.66) matchedKeywords += 0.5;
  }
  const kwScore = p.keywords.length ? Math.min(1, matchedKeywords / Math.min(p.keywords.length, 3)) : 0;

  // 2. Strong signals: amounts, limits, promo codes that occur in the reference title/expected/actual/keywords.
  const matchedStrong = [...p.strong].filter((s) => report.strong.has(s));
  const strongScore = p.strong.size ? Math.min(1, matchedStrong.length / Math.min(p.strong.size, 2)) : 0;

  // 3. Word overlap with the whole reference text (overlap coefficient, small sets damped).
  let inter = 0;
  for (const w of report.words) if (p.text.words.has(w)) inter++;
  const overlap = Math.min(1, inter / Math.max(4, Math.min(report.words.size, p.text.words.size)));

  let score = p.strong.size ? 0.45 * kwScore + 0.25 * strongScore + 0.3 * overlap : 0.6 * kwScore + 0.4 * overlap;

  // 4. Module hint from the form.
  let moduleMatch: boolean | null = null;
  if (moduleKey) {
    moduleMatch = p.moduleKeys.includes(moduleKey);
    score += moduleMatch ? 0.1 : -0.1;
  }
  score = Math.max(0, Math.min(1, score));
  return { profile: p, score: round(score), matchedKeywords, matchedStrong, overlap: round(overlap), moduleMatch };
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function explain(s: Scored): string {
  const parts = [`ключевые слова: ${s.matchedKeywords}/${s.profile.keywords.length}`];
  if (s.profile.strong.size) {
    parts.push(
      `точные значения: ${s.matchedStrong.length ? s.matchedStrong.map((x) => x.split(':')[1]).join(', ') : 'нет совпадений'}`,
    );
  }
  parts.push(`пересечение текста: ${Math.round(s.overlap * 100)}%`);
  if (s.moduleMatch !== null) parts.push(s.moduleMatch ? 'модуль совпадает' : 'модуль не совпадает');
  return `${s.profile.bug.id} — score ${s.score.toFixed(2)} (${parts.join('; ')})`;
}

/**
 * Deterministic report → catalog matcher (PLAN §3.3, option «б»: no paid AI).
 *
 * found      — confidently matches a bug that is active for the student's tenant;
 * duplicate  — matches a bug the student was already credited for;
 * not_a_bug  — the report describes documented, correct behaviour (a catalog "look-alike");
 * unknown    — no confident match, ambiguous, or the matching bug is not in the student's release
 *              → goes to the teacher for manual review.
 */
export function matchReport(report: BugReportInput, catalog: Catalog, options: MatchOptions): MatchResult {
  const threshold = options.threshold ?? 0.45;
  const margin = options.ambiguityMargin ?? 0.05;
  const lookStrong = options.lookalikeStrong ?? 0.75;
  const lookWeak = options.lookalikeWeak ?? 0.6;
  const active = new Set(options.activeIds);
  const already = new Set(options.alreadyFoundIds ?? []);

  const analyzed = analyze(joinText([report.title, report.steps, report.expected, report.actual]));
  const moduleKey = reportModuleKey(report.module);
  const reasons: string[] = [];

  if (analyzed.words.size < 3) {
    return {
      verdict: 'unknown',
      score: 0,
      reasons: ['Слишком короткий репорт: недостаточно текста для сопоставления с каталогом'],
      candidates: [],
    };
  }

  const ps = profiles(catalog);
  const scored = ps.map((p) => scoreBug(p, analyzed, moduleKey)).sort((a, b) => b.score - a.score);
  const candidates = scored.slice(0, 3).filter((s) => s.score > 0).map((s) => ({ bugId: s.profile.bug.id, score: s.score }));

  // Look-alikes: phrases of expected behaviour that are often reported as bugs.
  const titleNeg = analyze(report.title).all.has(NEG);
  let bestLook: { bugId: string; sim: number; phrase: string } | null = null;
  for (const p of ps) {
    p.lookalikes.forEach((l, i) => {
      // A negation flips the meaning: the phrase and the report TITLE (the claim itself) must agree on it.
      if (l.all.has(NEG) !== titleNeg) return;
      // A look-alike that names exact values (29.99, FIRST10) only applies when one of them is in the report.
      const lStrong = [...l.strong].filter(isStrong);
      if (lStrong.length && !lStrong.some((t) => analyzed.strong.has(t))) return;
      const sim = phraseCoverage(l, analyzed);
      if (!bestLook || sim > bestLook.sim) bestLook = { bugId: p.bug.id, sim, phrase: p.bug.not_a_bug_lookalikes[i] };
    });
  }
  const look = bestLook as { bugId: string; sim: number; phrase: string } | null;

  const bestActive = scored.find((s) => active.has(s.profile.bug.id));
  const best = scored[0];

  // The look-alike must explain the report better than the reference title of the closest bug does.
  const rival = best;
  const rivalTitleSim = rival ? phraseCoverage(rival.profile.title, analyzed) : 0;
  const lookWins =
    !!look &&
    ((look.sim >= lookStrong && look.sim > rivalTitleSim) ||
      (look.sim >= lookWeak && (!bestActive || bestActive.score < threshold)));
  if (look && lookWins) {
    reasons.push(`Похоже на ожидаемое поведение по требованиям: «${look.phrase}» (совпадение ${Math.round(look.sim * 100)}%)`);
    return { verdict: 'not_a_bug', bugId: look.bugId, score: round(look.sim), reasons, candidates };
  }

  if (!best || best.score < threshold) {
    reasons.push(`Нет уверенного совпадения с каталогом (порог ${threshold})`);
    if (best && best.score > 0) reasons.push(`Ближайший: ${explain(best)}`);
    return { verdict: 'unknown', score: best ? best.score : 0, reasons, candidates };
  }

  if (!bestActive || bestActive.score < threshold || best.score - bestActive.score > margin) {
    reasons.push(`Похоже на ${best.profile.bug.id}, но этот баг не активен в релизе/окружении студента — нужна проверка учителем`);
    reasons.push(explain(best));
    return { verdict: 'unknown', score: best.score, reasons, candidates };
  }

  const runnerUp = scored.find((s) => s !== bestActive && active.has(s.profile.bug.id));
  if (runnerUp && runnerUp.score >= threshold && bestActive.score - runnerUp.score < margin) {
    reasons.push(`Неоднозначно: ${bestActive.profile.bug.id} и ${runnerUp.profile.bug.id} почти одинаково похожи — нужна проверка учителем`);
    reasons.push(explain(bestActive), explain(runnerUp));
    return { verdict: 'unknown', score: bestActive.score, reasons, candidates };
  }

  const id = bestActive.profile.bug.id;
  reasons.push(explain(bestActive));
  if (already.has(id)) {
    reasons.unshift(`Этот баг (${id}) уже засчитан ранее`);
    return { verdict: 'duplicate', bugId: id, score: bestActive.score, reasons, candidates };
  }
  return { verdict: 'found', bugId: id, score: bestActive.score, reasons, candidates };
}
