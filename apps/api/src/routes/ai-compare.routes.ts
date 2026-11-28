/**
 * «Сравнение ИИ» — blind comparison of tutor models (/api/ai-compare/*).
 *
 * Who: teachers (only the courses they teach), CEO, ADMIN, SUPER_ADMIN. EDITOR, students, parents: no.
 * The CEO is read-only everywhere else; here rating (and generating, when enabled) is explicitly allowed:
 * these routes use their own preHandler (aiCompareAuth) instead of adminAuth / anyAuth, so the CEO
 * write block does not apply. CSRF (global onRequest hook) still applies to every POST.
 *
 *   GET  /config            — generation on/off, daily limits
 *   GET  /courses           — courses (+ lessons) the viewer may compare on
 *   POST /run               — generate 3 answers via the API key. OFF unless AI_COMPARE_GENERATE=true
 *                             (403 AI_COMPARE_READONLY). On production answers come from the owner's
 *                             local runner (scripts/ai-compare-run.mjs, source 'subscription').
 *   POST /rate              — {runId, label, score 1–5, comment?}; one rating per viewer per answer (upsert)
 *   GET  /runs              — paginated list (everyone's runs, teachers: their courses only)
 *   GET  /runs/:id          — one run; model names / cost revealed after the viewer rated all answers
 *   GET  /summary           — per model: avg score, ratings, latency, cost, wins, by rater role, by locale
 *
 * The records are NOT student data: nothing here touches AiChatMessage / AiChatSession, so they never
 * show up in student or AI-conversation analytics.
 */
import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { randomInt } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { mustChangePasswordFor, PASSWORD_CHANGE_REQUIRED } from '../middleware/auth.middleware.js';
import { getClaudeClient } from '../utils/claude.js';
import {
  buildCompareContext,
  COMPARE_LOCALES,
  COMPARE_MODELS,
  CompareLocale,
  CompareModel,
  costFromUsage,
  estimateCostFromChars,
  LABELS,
  modelById,
  shuffled,
} from '../utils/ai-compare.js';

const DAILY_RUNS_PER_USER = 30;
const MAX_QUESTION = 2000;
const MAX_COMMENT = 2000;

const generationEnabled = () => ['1', 'true', 'yes'].includes((process.env.AI_COMPARE_GENERATE || '').toLowerCase());
const dailyUsdCap = () => {
  const raw = (process.env.AI_COMPARE_DAILY_USD || '').trim();
  const v = Number(raw);
  return raw && Number.isFinite(v) && v >= 0 ? v : 5;
};

interface Viewer {
  id: string;
  type: 'admin' | 'teacher';
  role: string; // SUPER_ADMIN | ADMIN | CEO | TEACHER
}

const ADMIN_ROLES = new Set(['SUPER_ADMIN', 'ADMIN', 'CEO']);
const viewers = new WeakMap<FastifyRequest, Viewer>();
const viewerOf = (r: FastifyRequest) => viewers.get(r)!;

async function aiCompareAuth(request: FastifyRequest, reply: FastifyReply) {
  try {
    await request.jwtVerify();
  } catch {
    return reply.status(401).send({ success: false, message: 'Unauthorized' });
  }
  const { id, type } = request.user;
  if (request.user.viewAs || (type !== 'admin' && type !== 'teacher')) {
    return reply.status(403).send({ success: false, message: 'Teacher or admin access required' });
  }
  if (await mustChangePasswordFor(request)) {
    return reply.status(403).send({ success: false, code: PASSWORD_CHANGE_REQUIRED, message: 'Password change required' });
  }
  // Role / active flag re-read from the database (the JWT keeps the role from login time)
  if (type === 'admin') {
    const u = await request.server.prisma.user.findUnique({ where: { id }, select: { role: true, isActive: true } });
    if (!u || !u.isActive || !ADMIN_ROLES.has(u.role)) {
      return reply.status(403).send({ success: false, message: 'Not available for this role' });
    }
    viewers.set(request, { id, type, role: u.role });
  } else {
    const t = await request.server.prisma.teacher.findUnique({ where: { id }, select: { isActive: true } });
    if (!t || !t.isActive) return reply.status(403).send({ success: false, message: 'Teacher access required' });
    viewers.set(request, { id, type, role: 'TEACHER' });
  }
}

const startOfUtcDay = () => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d;
};

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

export async function aiCompareRoutes(server: FastifyInstance) {
  const prisma = server.prisma;

  /** Course ids a teacher teaches; null = every course (admin roles). */
  async function allowedCourseIds(v: Viewer): Promise<string[] | null> {
    if (v.type === 'admin') return null;
    const rows = await prisma.teacherCourse.findMany({ where: { teacherId: v.id }, select: { courseId: true } });
    return rows.map((r) => r.courseId);
  }

  async function canUseCourse(v: Viewer, courseId: string) {
    if (v.type === 'admin') return true;
    const tc = await prisma.teacherCourse.findUnique({ where: { teacherId_courseId: { teacherId: v.id, courseId } } });
    return !!tc;
  }

  /** Display names of askers / raters. */
  async function namesFor(people: Array<{ id: string; type: string }>) {
    const adminIds = [...new Set(people.filter((p) => p.type === 'admin').map((p) => p.id))];
    const teacherIds = [...new Set(people.filter((p) => p.type === 'teacher').map((p) => p.id))];
    const [admins, teachers] = await Promise.all([
      adminIds.length ? prisma.user.findMany({ where: { id: { in: adminIds } }, select: { id: true, name: true, role: true } }) : [],
      teacherIds.length ? prisma.teacher.findMany({ where: { id: { in: teacherIds } }, select: { id: true, nameAz: true, nameRu: true, nameEn: true } }) : [],
    ]);
    const map = new Map<string, { name: string; nameRu?: string; nameEn?: string; role: string }>();
    for (const a of admins) map.set(`admin:${a.id}`, { name: a.name, role: a.role });
    for (const t of teachers) map.set(`teacher:${t.id}`, { name: t.nameAz, nameRu: t.nameRu, nameEn: t.nameEn, role: 'TEACHER' });
    return (id: string, type: string) => map.get(`${type}:${id}`) || { name: '—', role: type === 'teacher' ? 'TEACHER' : '' };
  }

  async function titlesFor(courseIds: string[], lessonIds: string[]) {
    const [courses, lessons] = await Promise.all([
      courseIds.length ? prisma.course.findMany({ where: { id: { in: courseIds } }, select: { id: true, titleAz: true, titleRu: true, titleEn: true } }) : [],
      lessonIds.length ? prisma.lesson.findMany({ where: { id: { in: lessonIds } }, select: { id: true, titleAz: true, titleRu: true, titleEn: true, order: true } }) : [],
    ]);
    return {
      course: new Map(courses.map((c) => [c.id, c])),
      lesson: new Map(lessons.map((l) => [l.id, l])),
    };
  }

  const runInclude = {
    answers: {
      orderBy: { label: 'asc' as const },
      include: { ratings: { select: { raterId: true, raterType: true, raterRole: true, score: true, comment: true, updatedAt: true } } },
    },
  };
  type RunWithAnswers = Prisma.AiCompareRunGetPayload<{ include: typeof runInclude }>;

  async function runDetail(run: RunWithAnswers, v: Viewer) {
    const mine = (a: RunWithAnswers['answers'][number]) => a.ratings.find((r) => r.raterId === v.id && r.raterType === v.type);
    const revealed = run.answers.length > 0 && run.answers.every((a) => !!mine(a));
    const titles = await titlesFor([run.courseId], run.lessonId ? [run.lessonId] : []);
    const name = await namesFor([
      { id: run.userId, type: run.userType },
      ...(revealed ? run.answers.flatMap((a) => a.ratings.map((r) => ({ id: r.raterId, type: r.raterType }))) : []),
    ]);
    return {
      id: run.id,
      courseId: run.courseId,
      course: titles.course.get(run.courseId) || null,
      lessonId: run.lessonId,
      lesson: run.lessonId ? titles.lesson.get(run.lessonId) || null : null,
      question: run.question,
      locale: run.locale,
      source: run.source,
      createdAt: run.createdAt,
      asker: { ...name(run.userId, run.userType), type: run.userType, isMe: run.userId === v.id && run.userType === v.type },
      revealed,
      answers: run.answers.map((a) => {
        const my = mine(a);
        const base = {
          id: a.id,
          label: a.label,
          text: a.text,
          latencyMs: a.latencyMs,
          myScore: my?.score ?? null,
          myComment: my?.comment ?? null,
        };
        if (!revealed) return base;
        const scores = a.ratings.map((r) => r.score);
        return {
          ...base,
          model: a.model,
          inputTokens: a.inputTokens,
          outputTokens: a.outputTokens,
          cacheReadTokens: a.cacheReadTokens,
          cacheWriteTokens: a.cacheWriteTokens,
          costUsd: a.costUsd !== null ? Number(a.costUsd) : null,
          estCostUsd: run.source === 'subscription' ? round(estimateCostFromChars(a.model, run.promptChars || 0, a.text.length), 5) : null,
          avgScore: scores.length ? round(scores.reduce((s, x) => s + x, 0) / scores.length) : null,
          ratingsCount: scores.length,
          ratings: a.ratings.map((r) => ({
            score: r.score,
            comment: r.comment,
            raterRole: r.raterRole,
            raterName: name(r.raterId, r.raterType).name,
            isMe: r.raterId === v.id && r.raterType === v.type,
          })),
        };
      }),
    };
  }

  async function loadRunFor(v: Viewer, id: string) {
    const run = await prisma.aiCompareRun.findUnique({ where: { id }, include: runInclude });
    if (!run) return null;
    if (!(await canUseCourse(v, run.courseId))) return null;
    return run;
  }

  // ------------------------------------------------------------------
  server.get('/config', { preHandler: [aiCompareAuth] }, async (request, reply) => {
    const v = viewerOf(request);
    const runsToday = await prisma.aiCompareRun.count({
      where: { userId: v.id, userType: v.type, createdAt: { gte: startOfUtcDay() }, source: 'api' },
    });
    return reply.send({
      success: true,
      data: {
        generateEnabled: generationEnabled(),
        dailyRunLimit: DAILY_RUNS_PER_USER,
        runsToday,
        models: COMPARE_MODELS.map((m) => m.id),
        role: v.role,
      },
    });
  });

  server.get('/courses', { preHandler: [aiCompareAuth] }, async (request, reply) => {
    const v = viewerOf(request);
    const ids = await allowedCourseIds(v);
    const courses = await prisma.course.findMany({
      where: ids === null ? {} : { id: { in: ids } },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      select: {
        id: true, slug: true, titleAz: true, titleRu: true, titleEn: true, isActive: true,
        lessons: { orderBy: { order: 'asc' }, select: { id: true, order: true, titleAz: true, titleRu: true, titleEn: true } },
      },
    });
    return reply.send({ success: true, data: courses });
  });

  // ------------------------------------------------------------------
  server.post('/run', {
    preHandler: [aiCompareAuth],
    config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    if (!generationEnabled()) {
      return reply.status(403).send({
        success: false,
        code: 'AI_COMPARE_READONLY',
        message: 'Generation is disabled on this server: answers are prepared in advance, you can rate them.',
      });
    }
    const v = viewerOf(request);
    const body = (request.body || {}) as { courseId?: string; lessonId?: string | null; question?: string; locale?: string };
    const question = (body.question || '').trim();
    const locale = (COMPARE_LOCALES as string[]).includes(body.locale || '') ? (body.locale as CompareLocale) : 'az';
    if (!body.courseId) return reply.status(400).send({ success: false, message: 'courseId is required' });
    if (!question) return reply.status(400).send({ success: false, message: 'Question is required' });
    if (question.length > MAX_QUESTION) return reply.status(400).send({ success: false, message: `Question too long (max ${MAX_QUESTION})` });
    if (!(await canUseCourse(v, body.courseId))) {
      return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
    }

    // Limits: per user per day, and a global daily cost cap (API runs only)
    const since = startOfUtcDay();
    const mineToday = await prisma.aiCompareRun.count({
      where: { userId: v.id, userType: v.type, createdAt: { gte: since }, source: 'api' },
    });
    if (mineToday >= DAILY_RUNS_PER_USER) {
      return reply.status(429).send({
        success: false, code: 'AI_COMPARE_USER_LIMIT',
        message: `Daily limit reached (${DAILY_RUNS_PER_USER} comparisons per day). Please come back tomorrow.`,
      });
    }
    const spent = await prisma.aiCompareAnswer.aggregate({
      _sum: { costUsd: true },
      where: { run: { createdAt: { gte: since }, source: 'api' } },
    });
    const spentUsd = Number(spent._sum.costUsd || 0);
    if (spentUsd >= dailyUsdCap()) {
      return reply.status(429).send({
        success: false, code: 'AI_COMPARE_BUDGET',
        message: 'Today\'s comparison budget is used up. Please come back tomorrow.',
      });
    }

    const ctx = await buildCompareContext(prisma, { courseId: body.courseId, lessonId: body.lessonId || null, question, locale });
    if (!ctx) return reply.status(404).send({ success: false, message: 'Course or lesson not found' });

    let anthropic;
    try {
      anthropic = getClaudeClient();
    } catch (err: any) {
      return reply.status(503).send({ success: false, message: err?.message || 'AI is not configured' });
    }

    // The system block (prompt + materials) is cached; a cache is per model, so it pays off on later
    // runs of the same course/lesson (5 min TTL). Haiku 4.5 caches only prompts ≥ 4096 tokens.
    const system = [{ type: 'text' as const, text: ctx.systemPrompt, cache_control: { type: 'ephemeral' as const } }];
    const callModel = async (m: CompareModel) => {
      const started = Date.now();
      const params: any = {
        model: m.id,
        max_tokens: m.maxTokens,
        system,
        messages: [{ role: 'user', content: question }],
      };
      if (m.effort) params.output_config = { effort: m.effort };
      const res: any = await anthropic.messages.create(params);
      const latencyMs = Date.now() - started;
      let text = (res.content || []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('').trim();
      if (res.stop_reason === 'refusal' && !text) text = '_(refusal)_';
      if (res.stop_reason === 'max_tokens') text += '\n\n_(…)_';
      const u = res.usage || {};
      return {
        model: m.id,
        text: text || '_(empty answer)_',
        latencyMs,
        inputTokens: u.input_tokens ?? null,
        outputTokens: u.output_tokens ?? null,
        cacheReadTokens: u.cache_read_input_tokens ?? null,
        cacheWriteTokens: u.cache_creation_input_tokens ?? null,
        costUsd: costFromUsage(m.id, u),
      };
    };

    const results = await Promise.allSettled(COMPARE_MODELS.map(callModel));
    const failed = results
      .map((r, i) => (r.status === 'rejected' ? `${COMPARE_MODELS[i].id}: ${(r.reason as any)?.message || r.reason}` : null))
      .filter(Boolean);
    if (failed.length) {
      request.log.error({ failed }, 'ai-compare: model call failed');
      return reply.status(502).send({ success: false, message: 'One of the models did not answer. Please try again.' });
    }
    const answers = shuffled(results.map((r) => (r as PromiseFulfilledResult<Awaited<ReturnType<typeof callModel>>>).value), randomInt);

    const run = await prisma.aiCompareRun.create({
      data: {
        userId: v.id, userType: v.type, courseId: body.courseId, lessonId: body.lessonId || null,
        question, locale, source: 'api', promptChars: ctx.systemPrompt.length + question.length,
        answers: {
          create: answers.map((a, i) => ({
            label: LABELS[i], model: a.model, text: a.text, latencyMs: a.latencyMs,
            inputTokens: a.inputTokens, outputTokens: a.outputTokens,
            cacheReadTokens: a.cacheReadTokens, cacheWriteTokens: a.cacheWriteTokens,
            costUsd: new Prisma.Decimal(a.costUsd.toFixed(5)),
          })),
        },
      },
      include: runInclude,
    });
    return reply.send({ success: true, data: await runDetail(run, v) });
  });

  // ------------------------------------------------------------------
  server.post('/rate', { preHandler: [aiCompareAuth] }, async (request, reply) => {
    const v = viewerOf(request);
    const body = (request.body || {}) as { runId?: string; label?: string; score?: number; comment?: string | null };
    const score = Number(body.score);
    if (!body.runId || !body.label) return reply.status(400).send({ success: false, message: 'runId and label are required' });
    if (!Number.isInteger(score) || score < 1 || score > 5) {
      return reply.status(400).send({ success: false, message: 'Score must be an integer 1–5' });
    }
    const comment = typeof body.comment === 'string' ? body.comment.trim().slice(0, MAX_COMMENT) : '';
    const run = await loadRunFor(v, body.runId);
    if (!run) return reply.status(404).send({ success: false, message: 'Comparison not found' });
    const answer = run.answers.find((a) => a.label === body.label);
    if (!answer) return reply.status(404).send({ success: false, message: 'Answer not found' });

    await prisma.aiCompareRating.upsert({
      where: { answerId_raterId_raterType: { answerId: answer.id, raterId: v.id, raterType: v.type } },
      create: { answerId: answer.id, raterId: v.id, raterType: v.type, raterRole: v.role, score, comment: comment || null },
      update: { score, comment: comment || null, raterRole: v.role },
    });
    const fresh = await prisma.aiCompareRun.findUnique({ where: { id: run.id }, include: runInclude });
    return reply.send({ success: true, data: await runDetail(fresh!, v) });
  });

  // ------------------------------------------------------------------
  server.get('/runs', { preHandler: [aiCompareAuth] }, async (request, reply) => {
    const v = viewerOf(request);
    const q = request.query as { page?: string; limit?: string; mine?: string; courseId?: string; unrated?: string };
    const page = Math.max(1, parseInt(q.page || '1', 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(q.limit || '20', 10) || 20));
    const ids = await allowedCourseIds(v);
    const where: Prisma.AiCompareRunWhereInput = {};
    if (ids !== null) where.courseId = { in: ids };
    if (q.courseId) where.courseId = ids === null || ids.includes(q.courseId) ? q.courseId : '__none__';
    if (q.mine === '1') Object.assign(where, { userId: v.id, userType: v.type });
    if (q.unrated === '1') {
      // At least one answer this viewer has not rated yet
      where.answers = { some: { ratings: { none: { raterId: v.id, raterType: v.type } } } };
    }

    const [total, runs] = await Promise.all([
      prisma.aiCompareRun.count({ where }),
      prisma.aiCompareRun.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: runInclude,
      }),
    ]);
    const titles = await titlesFor([...new Set(runs.map((r) => r.courseId))], runs.map((r) => r.lessonId).filter((x): x is string => !!x));
    const name = await namesFor(runs.map((r) => ({ id: r.userId, type: r.userType })));
    const items = runs.map((r) => {
      const myRated = r.answers.filter((a) => a.ratings.some((x) => x.raterId === v.id && x.raterType === v.type)).length;
      const revealed = r.answers.length > 0 && myRated === r.answers.length;
      const raters = new Set(r.answers.flatMap((a) => a.ratings.map((x) => `${x.raterType}:${x.raterId}`)));
      return {
        id: r.id,
        question: r.question,
        locale: r.locale,
        source: r.source,
        createdAt: r.createdAt,
        course: titles.course.get(r.courseId) || null,
        lesson: r.lessonId ? titles.lesson.get(r.lessonId) || null : null,
        asker: { ...name(r.userId, r.userType), type: r.userType },
        ratersCount: raters.size,
        myRated,
        answersCount: r.answers.length,
        revealed,
        // Scores of others are shown only after the viewer has rated (no anchoring)
        scores: revealed
          ? r.answers.map((a) => ({
            label: a.label,
            model: a.model,
            avgScore: a.ratings.length ? round(a.ratings.reduce((s, x) => s + x.score, 0) / a.ratings.length) : null,
            ratingsCount: a.ratings.length,
          }))
          : null,
      };
    });
    return reply.send({ success: true, data: { items, total, page, limit, pages: Math.ceil(total / limit) } });
  });

  server.get('/runs/:id', { preHandler: [aiCompareAuth] }, async (request, reply) => {
    const v = viewerOf(request);
    const { id } = request.params as { id: string };
    const run = await loadRunFor(v, id);
    if (!run) return reply.status(404).send({ success: false, message: 'Comparison not found' });
    return reply.send({ success: true, data: await runDetail(run, v) });
  });

  // ------------------------------------------------------------------
  server.get('/summary', { preHandler: [aiCompareAuth] }, async (request, reply) => {
    const runs = await prisma.aiCompareRun.findMany({
      include: { answers: { include: { ratings: { select: { score: true, raterRole: true } } } } },
    });

    type Acc = {
      scoreSum: number; ratings: number; answers: number; latencySum: number;
      apiCostSum: number; apiAnswers: number; estCostSum: number; estAnswers: number; wins: number;
      byRole: Record<string, { sum: number; count: number }>;
      byLocale: Record<string, { sum: number; count: number; wins: number; answers: number }>;
      bySource: Record<string, number>;
    };
    const acc = new Map<string, Acc>();
    const get = (model: string): Acc => {
      let a = acc.get(model);
      if (!a) {
        a = { scoreSum: 0, ratings: 0, answers: 0, latencySum: 0, apiCostSum: 0, apiAnswers: 0, estCostSum: 0, estAnswers: 0, wins: 0, byRole: {}, byLocale: {}, bySource: {} };
        acc.set(model, a);
      }
      return a;
    };
    for (const m of COMPARE_MODELS) get(m.id);

    let ratedRuns = 0;
    for (const run of runs) {
      const avgs: Array<{ model: string; avg: number }> = [];
      for (const ans of run.answers) {
        const a = get(ans.model);
        a.answers++;
        a.latencySum += ans.latencyMs;
        a.bySource[run.source] = (a.bySource[run.source] || 0) + 1;
        const loc = (a.byLocale[run.locale] ||= { sum: 0, count: 0, wins: 0, answers: 0 });
        loc.answers++;
        if (run.source === 'api' && ans.costUsd !== null) {
          a.apiCostSum += Number(ans.costUsd);
          a.apiAnswers++;
        } else {
          a.estCostSum += estimateCostFromChars(ans.model, run.promptChars || 0, ans.text.length);
          a.estAnswers++;
        }
        for (const r of ans.ratings) {
          a.scoreSum += r.score;
          a.ratings++;
          const role = (a.byRole[r.raterRole] ||= { sum: 0, count: 0 });
          role.sum += r.score;
          role.count++;
          loc.sum += r.score;
          loc.count++;
        }
        if (ans.ratings.length) avgs.push({ model: ans.model, avg: ans.ratings.reduce((s, r) => s + r.score, 0) / ans.ratings.length });
      }
      // Win = best average score in the run (ties share the win); only runs where every answer is rated
      if (avgs.length === run.answers.length && avgs.length > 1) {
        ratedRuns++;
        const best = Math.max(...avgs.map((x) => x.avg));
        const winners = avgs.filter((x) => x.avg === best);
        for (const w of winners) {
          get(w.model).wins += 1 / winners.length;
          get(w.model).byLocale[run.locale].wins += 1 / winners.length;
        }
      }
    }

    const models = [...acc.entries()].map(([model, a]) => ({
      model,
      known: !!modelById(model),
      avgScore: a.ratings ? round(a.scoreSum / a.ratings) : null,
      ratingsCount: a.ratings,
      answersCount: a.answers,
      avgLatencyMs: a.answers ? Math.round(a.latencySum / a.answers) : null,
      avgCostUsd: a.apiAnswers ? round(a.apiCostSum / a.apiAnswers, 5) : null,
      apiAnswers: a.apiAnswers,
      estCostUsd: a.estAnswers ? round(a.estCostSum / a.estAnswers, 5) : null,
      estAnswers: a.estAnswers,
      wins: round(a.wins, 2),
      bySource: a.bySource,
      byRole: Object.fromEntries(Object.entries(a.byRole).map(([k, x]) => [k, { avgScore: round(x.sum / x.count), count: x.count }])),
      byLocale: Object.fromEntries(Object.entries(a.byLocale).map(([k, x]) => [k, {
        avgScore: x.count ? round(x.sum / x.count) : null, count: x.count, wins: round(x.wins, 2), answers: x.answers,
      }])),
    }));
    return reply.send({ success: true, data: { models, runsCount: runs.length, ratedRuns } });
  });
}
