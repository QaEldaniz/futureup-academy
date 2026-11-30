import { analyze, fold } from './text.js';

/** Everything a bug-report form may contain. Only title/steps/expected/actual are required by the matcher. */
export interface QualityReportInput {
  title?: string | null;
  steps?: string | string[] | null;
  expected?: string | null;
  actual?: string | null;
  /** Environment: "stage", "prod", browser/OS, device … */
  environment?: string | null;
  /** Build / release / app version: "1.1", "v1.2", "1.4.0 (57)". */
  build?: string | null;
  severity?: string | null;
  priority?: string | null;
  /** Screenshots, logs, request-id … */
  attachments?: string[] | null;
}

export type QualityCriterionId = 'title' | 'steps' | 'expected' | 'actual' | 'environment' | 'severity_priority';

export interface QualityCriterion {
  id: QualityCriterionId;
  label: string;
  score: number;
  max: number;
  /** Feedback for the student, in Russian. Empty array = nothing to improve. */
  feedback: string[];
}

export interface QualityResult {
  /** 0–100. */
  score: number;
  criteria: QualityCriterion[];
  /** Short overall summary in Russian. */
  summary: string;
}

const SEVERITIES = ['blocker', 'critical', 'major', 'minor', 'trivial', 'блокирующий', 'критический', 'значительный', 'незначительный', 'тривиальный'];
const PRIORITIES = ['highest', 'high', 'medium', 'low', 'lowest', 'p0', 'p1', 'p2', 'p3', 'p4', 'высокий', 'средний', 'низкий'];

/** Whole-word alternation that also works for Cyrillic/Azerbaijani (JS \\b is ASCII-only). */
function w(words: string[]): string {
  return `(?<!\\p{L})(?:${words.join('|')})(?!\\p{L})`;
}

/** Titles that say nothing ("не работает", "баг", "ошибка", "doesn't work", "işləmir"). */
const VAGUE_TITLE = /^(не работает|ничего не работает|баг|ошибка|проблема|bug|error|issue|problem|doesn'?t work|not working|broken|islemir|xeta|problem var)[.!\s]*$/i;
/** "where" markers of the title formula «Что — где — при каком условии». */
const WHERE = new RegExp(`(:|—| - |${w(['в', 'во', 'на', 'in', 'on', 'at', 'sehife', 'bolme', 'ekran', 'səhifə', 'bölmə', 'ekranı', 'ekranında'])})`, 'iu');
/** "condition" markers. */
const CONDITION = new RegExp(w(['при', 'если', 'после', 'когда', 'when', 'after', 'if', 'with', 'while', 'zaman', 'zamanı', 'sonra', 'eger', 'əgər', 'halda', 'olduqda', 'edildikdə', 'edəndə']), 'iu');
/** Concrete test data: numbers, quoted values, promo codes, emails, URLs, SKUs, request-ids. */
const CONCRETE = /(\d|«[^»]+»|"[^"]+"|“[^”]+”|'[^']+'|@|https?:\/\/|\/api\/|FM-\d+|[A-Z]{3,}\d{1,4})/;

function stepsList(steps: QualityReportInput['steps']): string[] {
  if (!steps) return [];
  if (Array.isArray(steps)) return steps.map((s) => s.trim()).filter(Boolean);
  return steps
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function similarity(a: string, b: string): number {
  const A = analyze(a).all;
  const B = analyze(b).all;
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / Math.max(A.size, B.size);
}

/**
 * Report quality rubric (PLAN §3.3 p.3), 0–100:
 *   title 20 · steps 25 · expected 15 · actual 15 · environment/build 15 · severity+priority 10.
 * Deterministic; every lost point has a Russian explanation the student can act on.
 */
export function reportQuality(report: QualityReportInput): QualityResult {
  const criteria: QualityCriterion[] = [];

  // ---- Title (20)
  {
    const title = (report.title ?? '').trim();
    const fb: string[] = [];
    let score = 0;
    if (!title) fb.push('Нет заголовка. Формула: «Что — где — при каком условии».');
    else if (VAGUE_TITLE.test(fold(title))) fb.push('Заголовок ничего не говорит о проблеме («не работает», «баг»). Опишите, что именно, где и при каком условии.');
    else {
      if (title.length >= 15 && title.length <= 140) score += 6;
      else if (title.length < 15) fb.push('Заголовок слишком короткий: из него не понять суть проблемы.');
      else fb.push('Заголовок слишком длинный (больше 140 символов): детали перенесите в шаги.');
      if (WHERE.test(title)) score += 7;
      else fb.push('В заголовке не указано, где проблема (страница, раздел, поле). Пример: «Корзина: …».');
      if (CONDITION.test(title)) score += 7;
      else fb.push('В заголовке нет условия: «при …», «после …», «если …».');
    }
    criteria.push({ id: 'title', label: 'Заголовок', score, max: 20, feedback: fb });
  }

  // ---- Steps (25)
  {
    const list = stepsList(report.steps);
    const fb: string[] = [];
    let score = 0;
    const numbered = Array.isArray(report.steps)
      ? list.length >= 2
      : list.filter((l) => /^\s*\d+\s*[.)]/.test(l)).length >= 2;
    if (list.length === 0) fb.push('Нет шагов воспроизведения. Без них разработчик ответит «Cannot reproduce».');
    else {
      if (list.length >= 2) score += 8;
      else fb.push('Один шаг — обычно этого мало. Разбейте действия на отдельные шаги.');
      if (numbered) score += 7;
      else fb.push('Пронумеруйте шаги: «1. …», «2. …».');
      if (list.some((l) => CONCRETE.test(l))) score += 6;
      else fb.push('В шагах нет конкретных данных: укажите значения, которые вводили (сумма, промокод, артикул, email).');
      if (list.every((l) => l.replace(/^\s*\d+\s*[.)]\s*/, '').length >= 5)) score += 4;
      else fb.push('Некоторые шаги слишком короткие или пустые.');
    }
    criteria.push({ id: 'steps', label: 'Шаги воспроизведения', score, max: 25, feedback: fb });
  }

  const expected = (report.expected ?? '').trim();
  const actual = (report.actual ?? '').trim();

  // ---- Expected (15)
  {
    const fb: string[] = [];
    let score = 0;
    if (!expected) fb.push('Нет ожидаемого результата. Возьмите его из требований (SRS), а не придумывайте.');
    else if (expected.length < 10) {
      score = 5;
      fb.push('Ожидаемый результат слишком краткий: опишите, что именно должно произойти.');
    } else {
      score = 12;
      if (/REQ-|требован|srs|спецификац/i.test(expected)) score = 15;
      else fb.push('Сошлитесь на требование (например, REQ-CART-4) — так ожидаемый результат нельзя оспорить.');
    }
    criteria.push({ id: 'expected', label: 'Ожидаемый результат', score, max: 15, feedback: fb });
  }

  // ---- Actual (15)
  {
    const fb: string[] = [];
    let score = 0;
    if (!actual) fb.push('Нет фактического результата: что произошло на самом деле.');
    else if (actual.length < 10) {
      score = 5;
      fb.push('Фактический результат слишком краткий: укажите, что именно вы увидели (значения, сообщение, код ответа).');
    } else if (expected && similarity(expected, actual) >= 0.85) {
      score = 4;
      fb.push('Фактический результат почти совпадает с ожидаемым — тогда это не баг. Опишите, в чём разница.');
    } else {
      score = 15;
    }
    criteria.push({ id: 'actual', label: 'Фактический результат', score, max: 15, feedback: fb });
  }

  // ---- Environment & build (15)
  {
    const fb: string[] = [];
    let score = 0;
    const env = (report.environment ?? '').trim();
    const build = (report.build ?? '').trim();
    if (env.length >= 3) score += 8;
    else fb.push('Не указано окружение: stage или prod, браузер и ОС (или устройство).');
    if (/\d+\.\d+/.test(build) || /\d+\.\d+/.test(env)) score += 7;
    else fb.push('Не указана версия/сборка (например, релиз 1.1 или «1.4.0 (57)»).');
    criteria.push({ id: 'environment', label: 'Окружение и сборка', score, max: 15, feedback: fb });
  }

  // ---- Severity & priority (10)
  {
    const fb: string[] = [];
    let score = 0;
    const sev = fold((report.severity ?? '').trim());
    const pri = fold((report.priority ?? '').trim());
    if (SEVERITIES.map(fold).includes(sev)) score += 5;
    else fb.push(sev ? `Неизвестная серьёзность «${report.severity}». Используйте Blocker / Critical / Major / Minor / Trivial.` : 'Не указана серьёзность (severity).');
    if (PRIORITIES.map(fold).includes(pri)) score += 5;
    else fb.push(pri ? `Неизвестный приоритет «${report.priority}». Используйте High / Medium / Low.` : 'Не указан приоритет (priority).');
    criteria.push({ id: 'severity_priority', label: 'Серьёзность и приоритет', score, max: 10, feedback: fb });
  }

  const total = criteria.reduce((s, c) => s + c.score, 0);
  const summary =
    total >= 85
      ? 'Отличный репорт: его можно сразу брать в работу.'
      : total >= 60
        ? 'Хороший репорт, но есть что улучшить.'
        : total >= 35
          ? 'Репорт требует доработки: разработчику не хватит данных.'
          : 'Репорт нужно переписать по шаблону: заголовок, шаги, ожидаемый и фактический результат.';
  return { score: total, criteria, summary };
}
