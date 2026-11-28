/**
 * "Heavy" AI jobs: per-student analytics and the topics analysis of AI-tutor conversations.
 *
 * Shared by the HTTP routes (ai-tutor.routes.ts / ai-conversations.routes.ts) and by the owner's
 * local runner (scripts/ai-analytics-run.mjs). Everything takes a Prisma client explicitly and
 * uses getClaudeClient(), so the runner can point it at any database and at the claude-cli provider.
 *
 * Owner's decision: on production only the AI-tutor chat uses the paid API. With
 * AI_OFFLOAD_HEAVY=true the generate/analyze/generate-quiz endpoints refuse (403 AI_RUN_LOCALLY)
 * and the owner refreshes analytics from his Mac with his Claude subscription.
 */
import type { PrismaClient } from '@prisma/client';
import { buildAnalyticsPrompt, getClaudeClient } from '../utils/claude.js';
import { isClaudeCliEnabled } from '../utils/claude-cli.js';

/* ------------------------------------------------------------------ */
/* Offload switch + local model picker                                 */
/* ------------------------------------------------------------------ */

export const AI_RUN_LOCALLY = 'AI_RUN_LOCALLY';

export function isAiOffloadHeavy(): boolean {
  return ['1', 'true', 'yes'].includes(String(process.env.AI_OFFLOAD_HEAVY || '').toLowerCase());
}

export const AI_RUN_LOCALLY_BODY = {
  success: false,
  code: AI_RUN_LOCALLY,
  message: 'This AI job is run by the school management outside the website. Existing results are still shown.',
} as const;

/** CLI model aliases the owner can pick while testing locally (claude-cli provider only). */
export const TEST_MODELS = ['opus', 'sonnet', 'haiku'] as const;
export type TestModel = (typeof TEST_MODELS)[number];

/**
 * The `testModel` from a request — honoured ONLY when the claude-cli provider is active
 * (never in production). Returns the model to send to messages.create/stream or null.
 */
export function pickTestModel(raw: unknown): TestModel | null {
  if (typeof raw !== 'string' || !(TEST_MODELS as readonly string[]).includes(raw)) return null;
  return isClaudeCliEnabled() ? (raw as TestModel) : null;
}

const DEFAULT_MODEL = 'claude-opus-5';

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

/**
 * Removes example quotes from the students' conversations (confusingTopics[].examples) for anyone
 * but a SUPER_ADMIN: teachers only get the list of topics.
 */
export function withoutChatQuotes<T extends Record<string, any>>(obj: T, full: boolean): T {
  if (full) return obj;
  const strip = (topics: unknown) => Array.isArray(topics)
    ? topics.map((t: any) => (t && typeof t === 'object' ? { topic: t.topic, count: t.count, lesson: t.lesson } : { topic: String(t) }))
    : topics;
  const out: any = { ...obj };
  if ('confusingTopics' in out) out.confusingTopics = strip(out.confusingTopics);
  if (out.chatActivity && typeof out.chatActivity === 'object') {
    out.chatActivity = { ...out.chatActivity, confusingTopics: strip(out.chatActivity.confusingTopics) };
  }
  return out;
}

/** The student's latest questions to the AI tutor (newest first), capped by count and characters. */
export async function recentStudentQuestions(
  prisma: PrismaClient,
  where: { studentId: string; courseId: string },
  maxMessages: number,
  maxChars: number,
) {
  const rows = await prisma.aiChatMessage.findMany({
    where: { ...where, role: 'user' },
    orderBy: { createdAt: 'desc' },
    take: maxMessages,
    select: { content: true, lessonId: true, createdAt: true },
  });
  const lessonIds = [...new Set(rows.map((r) => r.lessonId).filter((x): x is string => !!x))];
  const lessons = lessonIds.length
    ? await prisma.lesson.findMany({ where: { id: { in: lessonIds } }, select: { id: true, titleEn: true, titleRu: true, titleAz: true } })
    : [];
  const title = new Map(lessons.map((l) => [l.id, l.titleRu || l.titleEn || l.titleAz]));
  let budget = maxChars;
  const out: Array<{ content: string; lessonTitle: string | null; createdAt: Date }> = [];
  for (const r of rows) {
    const text = r.content.length > 600 ? r.content.slice(0, 600) + '…' : r.content;
    if (text.length > budget) break;
    budget -= text.length;
    out.push({ content: text, lessonTitle: r.lessonId ? title.get(r.lessonId) || null : null, createdAt: r.createdAt });
  }
  return out;
}

const textOf = (response: { content: Array<{ type: string; text?: string }> }) =>
  response.content.map((b) => (b.type === 'text' ? b.text || '' : '')).join('');

/* ------------------------------------------------------------------ */
/* (a) Per-student analytics → AiAnalyticsSnapshot + StudentAiProfile  */
/* ------------------------------------------------------------------ */

export interface StudentAnalyticsResult {
  studentId: string;
  studentName: string;
  error?: string;
  [k: string]: unknown;
}

export interface CourseAnalyticsOptions {
  courseId: string;
  period?: string;
  periodRef?: string;
  /** Feed the students' AI-tutor questions into the prompt (route: only when SUPER_ADMIN runs it). */
  useChats: boolean;
  /** Limit to these students (default: all ACTIVE non-test enrollments). */
  studentIds?: string[];
  /** Generate but don't write anything. */
  dryRun?: boolean;
  /** Model id for messages.create (default claude-opus-5; a CLI alias when testing locally). */
  model?: string;
  log?: { warn: (msg: string) => void; error: (err: unknown, msg: string) => void };
  /** Called after each student (progress output of the runner). */
  onStudent?: (r: StudentAnalyticsResult, index: number, total: number) => void;
}

/**
 * Generates analytics for every (selected) non-test student of a course, sequentially, exactly
 * like POST /analytics/:courseId/generate always did. Results are NOT stripped of chat quotes —
 * callers apply withoutChatQuotes for the audience.
 */
export async function generateCourseAnalytics(prisma: PrismaClient, opts: CourseAnalyticsOptions): Promise<StudentAnalyticsResult[]> {
  const { courseId, useChats } = opts;
  const period = opts.period || 'week';
  const log = opts.log || { warn: (m: string) => console.warn(m), error: (e: unknown, m: string) => console.error(m, e) };

  const course = await prisma.course.findUnique({ where: { id: courseId }, select: { titleEn: true } });

  const enrollments = await prisma.studentCourse.findMany({
    where: {
      courseId, status: 'ACTIVE', student: { isTest: false },
      ...(opts.studentIds ? { studentId: { in: opts.studentIds } } : {}),
    },
    include: { student: { select: { id: true, name: true } } },
  });

  const config = await prisma.aiTutorConfig.findUnique({ where: { courseId } });
  const locale = config?.locale || 'en';
  const anthropic = getClaudeClient();
  const results: StudentAnalyticsResult[] = [];

  for (const [i, enrollment] of enrollments.entries()) {
    const sid = enrollment.student.id;
    let result: StudentAnalyticsResult;

    try {
      const quizAttempts = await prisma.quizAttempt.findMany({
        where: { studentId: sid, quiz: { courseId } },
        select: { score: true, maxPoints: true, totalPoints: true, quizId: true },
        orderBy: { createdAt: 'desc' },
        take: 10,
      });

      // Full saved history (AiChatMessage, incl. messages the student "cleared"), newest first, capped.
      const chatCount = await prisma.aiChatMessage.count({ where: { studentId: sid, courseId, role: 'user' } });
      const questions = useChats ? await recentStudentQuestions(prisma, { studentId: sid, courseId }, 80, 12_000) : [];

      const assignments = await prisma.assignmentSubmission.findMany({
        where: { studentId: sid, assignment: { courseId } },
        select: { grade: true, status: true, assignmentId: true },
      });

      const prompt = buildAnalyticsPrompt({
        studentName: enrollment.student.name,
        courseName: course?.titleEn || 'Course',
        period,
        quizData: quizAttempts,
        chatSummary: {
          messageCount: chatCount,
          topics: [],
          questions: questions.map((q) => ({ lesson: q.lessonTitle, text: q.content, at: q.createdAt.toISOString().slice(0, 10) })),
        },
        assignmentData: assignments,
        locale,
      });

      // Claude Opus 5 thinks by default; thinking tokens count toward max_tokens.
      const response = await anthropic.messages.create({
        model: opts.model || DEFAULT_MODEL,
        max_tokens: 8000,
        messages: [{ role: 'user', content: prompt }],
      });
      if (response.stop_reason === 'refusal') throw new Error('AI declined to analyse this student');
      if (response.stop_reason === 'max_tokens') log.warn(`Analytics output truncated for student ${sid}`);

      // With thinking on, the first block is a thinking block — read the text block(s).
      const text = textOf(response as any) || '{}';
      let parsed;
      try {
        const jsonMatch = text.match(/\{[\s\S]*\}/);
        parsed = jsonMatch ? JSON.parse(jsonMatch[0]) : {};
      } catch {
        parsed = { strengths: [], weaknesses: [], recommendations: [], overallScore: 0, engagement: 'unknown' };
      }

      if (!opts.dryRun) {
        await prisma.aiAnalyticsSnapshot.create({
          data: {
            studentId: sid,
            courseId,
            period,
            periodRef: opts.periodRef || new Date().toISOString().slice(0, 10),
            strengths: parsed.strengths || [],
            weaknesses: parsed.weaknesses || [],
            recommendations: parsed.recommendations || [],
            overallScore: parsed.overallScore || null,
            engagement: parsed.engagement || null,
            quizScores: quizAttempts,
            chatActivity: {
              messageCount: chatCount,
              questionsAnalyzed: questions.length,
              usedConversations: useChats,
              confusingTopics: Array.isArray(parsed.confusingTopics) ? parsed.confusingTopics.slice(0, 15) : [],
            },
            assignmentData: assignments,
          },
        });

        // Update student AI profile strengths/weaknesses
        if (parsed.strengths?.length || parsed.weaknesses?.length) {
          await prisma.studentAiProfile.upsert({
            where: { studentId: sid },
            create: {
              studentId: sid,
              strengths: parsed.strengths || [],
              weaknesses: parsed.weaknesses || [],
              engagementLevel: parsed.engagement || null,
            },
            update: {
              strengths: parsed.strengths || [],
              weaknesses: parsed.weaknesses || [],
              engagementLevel: parsed.engagement || null,
            },
          });
        }
      }

      result = { studentId: sid, studentName: enrollment.student.name, ...parsed };
    } catch (err) {
      log.error(err, `Analytics generation failed for student ${sid}`);
      result = { studentId: sid, studentName: enrollment.student.name, error: 'Failed to generate' };
    }
    results.push(result);
    opts.onStudent?.(result, i, enrollments.length);
  }

  return results;
}

/* ------------------------------------------------------------------ */
/* (b) Topics analysis of the students' AI-tutor questions             */
/* ------------------------------------------------------------------ */

export class AiJobError extends Error {
  constructor(message: string, public status = 502) { super(message); this.name = 'AiJobError'; }
}

export interface TopicsAnalysis {
  topics: any[];
  questionsAnalyzed: number;
  students?: number;
  truncated?: boolean;
  days?: number;
  lessonId?: string | null;
  generatedAt?: string;
  model?: string;
}

/**
 * Latest stored analysis lives in SiteSetting under a "_private." key (the public GET /api/settings
 * filters that prefix out: the analysis quotes students' questions).
 */
export const TOPICS_KEY_PREFIX = '_private.ai_topics:';
export const topicsKey = (courseId: string, lessonId?: string | null) =>
  `${TOPICS_KEY_PREFIX}${courseId}${lessonId ? `:${lessonId}` : ''}`;

export async function getStoredTopicsAnalysis(prisma: PrismaClient, courseId: string, lessonId?: string | null): Promise<TopicsAnalysis | null> {
  const row = await prisma.siteSetting.findUnique({ where: { key: topicsKey(courseId, lessonId) } });
  if (!row) return null;
  try { return JSON.parse(row.value); } catch { return null; }
}

/**
 * Groups the students' latest questions (non-test students, last `days` days) into topics.
 * Same prompt and output as POST /conversations/:courseId/analyze; additionally stores the result
 * (unless dryRun) so it can be shown when the analysis was run elsewhere (owner's Mac).
 * Throws AiJobError on refusal / unparsable output; getClaudeClient() errors propagate.
 */
export async function analyzeCourseTopics(
  prisma: PrismaClient,
  opts: { courseId: string; lessonId?: string; days?: number; dryRun?: boolean; model?: string },
): Promise<TopicsAnalysis> {
  const { courseId } = opts;
  const days = Math.min(365, Math.max(1, Number(opts.days) || 30));
  const rows = await prisma.aiChatMessage.findMany({
    where: {
      courseId, role: 'user', student: { isTest: false },
      ...(opts.lessonId ? { lessonId: opts.lessonId } : {}),
      createdAt: { gte: new Date(Date.now() - days * 86400_000) },
    },
    orderBy: { createdAt: 'desc' },
    take: 300,
    select: { content: true, lessonId: true, studentId: true },
  });
  if (rows.length === 0) return { topics: [], questionsAnalyzed: 0 };

  const lessonIds = [...new Set(rows.map((r) => r.lessonId).filter((x): x is string => !!x))];
  const lessons = lessonIds.length ? await prisma.lesson.findMany({ where: { id: { in: lessonIds } }, select: { id: true, titleRu: true, titleEn: true, titleAz: true } }) : [];
  const title = new Map(lessons.map((l) => [l.id, l.titleRu || l.titleEn || l.titleAz]));
  let budget = 40_000;
  const lines: string[] = [];
  for (const r of rows) {
    const text = r.content.replace(/\s+/g, ' ').slice(0, 400);
    if (text.length > budget) break;
    budget -= text.length;
    lines.push(`- [${r.lessonId ? title.get(r.lessonId) || 'lesson' : 'no lesson'}] ${text}`);
  }
  const config = await prisma.aiTutorConfig.findUnique({ where: { courseId } });
  const lang = config?.locale === 'az' ? 'Azerbaijani' : config?.locale === 'en' ? 'English' : 'Russian';

  const anthropic = getClaudeClient();
  const prompt = `Below are students' questions to the course AI tutor (newest first). Group them into the topics
students ask about most / find hardest. Respond in ${lang}.

${lines.join('\n')}

Return ONLY a JSON object:
{"topics":[{"topic":"short topic name","lesson":"lesson title or null","count":5,"why":"one sentence on what is unclear","examples":["up to 3 short verbatim questions"]}]}
Sort by count descending, at most 15 topics.`;
  const model = opts.model || DEFAULT_MODEL;
  const response = await anthropic.messages.create({
    model,
    max_tokens: 12000,
    messages: [{ role: 'user', content: prompt }],
  });
  if (response.stop_reason === 'refusal') throw new AiJobError('The AI declined this analysis.');
  // With thinking on, the first block is a thinking block — read the text block(s).
  const text = textOf(response as any);
  let topics: any[] = [];
  try {
    const m = text.match(/\{[\s\S]*\}/);
    topics = m ? (JSON.parse(m[0]).topics || []) : [];
  } catch {
    throw new AiJobError('Failed to parse AI response. Please try again.');
  }
  const result: TopicsAnalysis = {
    topics: Array.isArray(topics) ? topics.slice(0, 15) : [],
    questionsAnalyzed: lines.length,
    students: new Set(rows.map((r) => r.studentId)).size,
    truncated: response.stop_reason === 'max_tokens',
  };

  if (!opts.dryRun) {
    const stored = { ...result, days, lessonId: opts.lessonId || null, generatedAt: new Date().toISOString(), model };
    const key = topicsKey(courseId, opts.lessonId);
    await prisma.siteSetting.upsert({
      where: { key },
      update: { value: JSON.stringify(stored) },
      create: { key, value: JSON.stringify(stored) },
    });
  }
  return result;
}

/* ------------------------------------------------------------------ */
/* Last update times (for the "run by the management" note)            */
/* ------------------------------------------------------------------ */

export async function lastAiUpdates(prisma: PrismaClient, courseId: string) {
  const [snap, topics] = await Promise.all([
    prisma.aiAnalyticsSnapshot.findFirst({
      where: { courseId, student: { isTest: false } }, orderBy: { createdAt: 'desc' }, select: { createdAt: true },
    }),
    getStoredTopicsAnalysis(prisma, courseId),
  ]);
  return { analyticsUpdatedAt: snap?.createdAt?.toISOString() || null, topicsUpdatedAt: topics?.generatedAt || null };
}
