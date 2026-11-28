/**
 * «Сравнение ИИ» — shared pieces of the blind model comparison (API route + local CLI runner
 * scripts/ai-compare-run.mjs):
 *   - the tutor context (system prompt + lesson materials), built EXACTLY like POST /api/ai-tutor/chat
 *     builds it for a student (same buildTutorSystemPrompt, same material filter/order/budget),
 *   - the compared models with their request parameters,
 *   - the price table and the cost helpers.
 *
 * Keep loadTutorMaterials() in sync with step 6 of the /chat route in routes/ai-tutor.routes.ts.
 */
import type { PrismaClient } from '@prisma/client';
import { buildTutorSystemPrompt, detectMessageLocale, TutorMaterial } from './claude.js';

/** Same cap as the student tutor (/chat): lesson-specific materials go first so they survive the cut. */
export const MAX_MATERIAL_CHARS = 60_000;

export type CompareLocale = 'az' | 'ru' | 'en';
export const COMPARE_LOCALES: CompareLocale[] = ['az', 'ru', 'en'];
export const LABELS = ['A', 'B', 'C'] as const;

/* ------------------------------------------------------------------ */
/* Models + prices                                                     */
/* ------------------------------------------------------------------ */

export interface CompareModel {
  id: string;
  /** Claude Code CLI alias for the local subscription runner. */
  cliAlias: 'opus' | 'sonnet' | 'haiku';
  maxTokens: number;
  /** output_config.effort; null = the model has no effort parameter (Haiku 4.5). */
  effort: 'medium' | null;
  /** USD per 1M tokens. */
  price: { input: number; output: number };
}

export const COMPARE_MODELS: CompareModel[] = [
  // The current student tutor: adaptive thinking (default on Opus 5), effort medium, 8000 tokens.
  { id: 'claude-opus-5', cliAlias: 'opus', maxTokens: 8000, effort: 'medium', price: { input: 5, output: 25 } },
  // Sonnet 5 also runs adaptive thinking by default and supports effort → same settings as the tutor.
  { id: 'claude-sonnet-5', cliAlias: 'sonnet', maxTokens: 8000, effort: 'medium', price: { input: 3, output: 15 } },
  // Haiku 4.5: no adaptive thinking and no effort parameter (it would be a 400).
  { id: 'claude-haiku-4-5', cliAlias: 'haiku', maxTokens: 2000, effort: null, price: { input: 1, output: 5 } },
];

export const CACHE_READ_MULT = 0.1;
export const CACHE_WRITE_MULT = 1.25;

export function modelById(id: string): CompareModel | undefined {
  return COMPARE_MODELS.find((m) => m.id === id);
}

export interface UsageLike {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

/** Exact cost of one API call from its usage block. */
export function costFromUsage(modelId: string, u: UsageLike): number {
  const m = modelById(modelId);
  if (!m) return 0;
  const inp = (u.input_tokens || 0) * m.price.input;
  const cacheRead = (u.cache_read_input_tokens || 0) * m.price.input * CACHE_READ_MULT;
  const cacheWrite = (u.cache_creation_input_tokens || 0) * m.price.input * CACHE_WRITE_MULT;
  const out = (u.output_tokens || 0) * m.price.output;
  return (inp + cacheRead + cacheWrite + out) / 1_000_000;
}

/** ≈ characters per token for az/ru/en mixed text (rough). */
export const CHARS_PER_TOKEN = 3.5;

/**
 * Approximate API cost of an answer from text lengths only (subscription runs have no billing):
 * prompt chars → input tokens (uncached), answer chars → output tokens. Thinking is not counted.
 */
export function estimateCostFromChars(modelId: string, promptChars: number, answerChars: number): number {
  const m = modelById(modelId);
  if (!m) return 0;
  const inTok = promptChars / CHARS_PER_TOKEN;
  const outTok = answerChars / CHARS_PER_TOKEN;
  return (inTok * m.price.input + outTok * m.price.output) / 1_000_000;
}

/* ------------------------------------------------------------------ */
/* Tutor context (identical to the student /chat route)                */
/* ------------------------------------------------------------------ */

/** Course-level + lesson-specific materials, same filter / order / budget as /chat step 6. */
export async function loadTutorMaterials(
  prisma: PrismaClient,
  courseId: string,
  lessonId?: string | null,
): Promise<TutorMaterial[]> {
  const rawMaterials = await prisma.aiTutorMaterial.findMany({
    where: lessonId
      ? { courseId, OR: [{ lessonId: null }, { lessonId }] }
      : { courseId, lessonId: null },
    orderBy: { order: 'asc' },
  });
  rawMaterials.sort((a, b) => Number(!!b.lessonId) - Number(!!a.lessonId));
  let budget = MAX_MATERIAL_CHARS;
  const kept = rawMaterials.filter((m) => {
    const len = (m.content || '').length;
    if (len > budget) return false;
    budget -= len;
    return true;
  });
  return kept.map((m) => ({
    title: m.title,
    content: m.content,
    tags: (m.tags as string[]) || undefined,
    notes: m.notes || undefined,
  }));
}

export interface CompareContext {
  systemPrompt: string;
  courseTitle: string;
  lessonTitle: string | null;
  materialsCount: number;
  tutorEnabled: boolean;
}

/**
 * System prompt for a "fresh" student (no AI profile, no history, no homework mode) asking `question`
 * in `locale` in the given course / lesson — what a new student would get from the tutor.
 */
export async function buildCompareContext(
  prisma: PrismaClient,
  p: { courseId: string; lessonId?: string | null; question: string; locale: CompareLocale },
): Promise<CompareContext | null> {
  const course = await prisma.course.findUnique({
    where: { id: p.courseId },
    select: { titleEn: true },
  });
  if (!course) return null;
  const config = await prisma.aiTutorConfig.findUnique({ where: { courseId: p.courseId } });

  let lessonName: string | undefined;
  if (p.lessonId) {
    const lesson = await prisma.lesson.findFirst({
      where: { id: p.lessonId, courseId: p.courseId },
      select: { titleEn: true },
    });
    if (!lesson) return null;
    lessonName = lesson.titleEn;
  }

  const materials = await loadTutorMaterials(prisma, p.courseId, p.lessonId);
  const systemPrompt = buildTutorSystemPrompt({
    courseName: course.titleEn || 'Course',
    lessonName,
    materials,
    // Same defaults as GET /api/ai-tutor/config when the course has no config row
    socraticMode: config?.socraticMode ?? true,
    locale: config?.locale ?? 'en',
    uiLocale: p.locale,
    messageLocale: detectMessageLocale(p.question),
    extraInstructions: config?.systemPromptExtra || undefined,
    isHomeworkHelp: false,
  });
  return {
    systemPrompt,
    courseTitle: course.titleEn,
    lessonTitle: lessonName ?? null,
    materialsCount: materials.length,
    tutorEnabled: !!config?.isEnabled,
  };
}

/** Fisher–Yates shuffle with a crypto RNG. */
export function shuffled<T>(arr: readonly T[], randomInt: (max: number) => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
