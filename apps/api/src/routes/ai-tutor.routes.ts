import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { adminAuth, studentAuth, adminOrTeacherAuth, anyAuth } from '../middleware/auth.middleware.js';
import { logServerEvent } from '../utils/events.js';
import { studentAccess, assignmentOpen, LOCKED_MESSAGE } from '../utils/lesson-access.js';
import { aiConversationRoutes, hasCourseAccess, isSuperAdmin } from './ai-conversations.routes.js';
import {
  getClaudeClient,
  buildTutorSystemPrompt,
  buildQuizGenerationPrompt,
  detectMessageLocale,
  TutorMaterial,
} from '../utils/claude.js';
import { extractContentFromUrl } from '../utils/url-parser.js';
import { corsOriginFor } from '../utils/cors-origins.js';
import { awardXP, checkAndAwardBadges } from '../utils/gamification.js';
import { isClaudeCliEnabled } from '../utils/claude-cli.js';
import {
  AI_RUN_LOCALLY_BODY, TEST_MODELS, generateCourseAnalytics, isAiOffloadHeavy, lastAiUpdates, pickTestModel, withoutChatQuotes,
} from '../services/ai-heavy.js';

/* ================================================================== */
/* AI Tutor Routes                                                     */
/* ================================================================== */

export async function aiTutorRoutes(server: FastifyInstance) {
  // Saved conversations: SUPER_ADMIN feed/search/export/analysis, teacher topic summary (no texts),
  // parent read-only feed (when granted). See ai-conversations.routes.ts.
  await aiConversationRoutes(server);

  // GET /capabilities?courseId= — what the web may offer:
  //  offloadHeavy: analytics / topics analysis / quiz generation are run by the owner outside the site
  //  (AI_OFFLOAD_HEAVY=true → those endpoints return 403 AI_RUN_LOCALLY);
  //  testModels: model picker for LOCAL testing, only while the claude-cli provider is active (never on prod).
  server.get('/capabilities', { preHandler: [anyAuth] }, async (request, reply) => {
    const { courseId } = request.query as { courseId?: string };
    const cli = isClaudeCliEnabled();
    const data: Record<string, unknown> = {
      offloadHeavy: isAiOffloadHeavy(),
      localCliProvider: cli,
      testModels: cli ? TEST_MODELS : [],
    };
    if (courseId && (request.user.type === 'admin' || request.user.type === 'teacher')
      && (await hasCourseAccess(server, request.user, courseId))) {
      Object.assign(data, await lastAiUpdates(server.prisma, courseId));
    }
    return reply.send({ success: true, data });
  });

  // ============================================================
  // TEACHER/ADMIN: Config & Materials
  // ============================================================

  // GET /config/:courseId — Get AI tutor config
  server.get('/config/:courseId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    const config = await server.prisma.aiTutorConfig.findUnique({ where: { courseId } });
    return reply.send({ success: true, data: config || { courseId, isEnabled: false, socraticMode: true, locale: 'en' } });
  });

  // PUT /config/:courseId — Create/update AI tutor config
  server.put('/config/:courseId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    const body = request.body as {
      isEnabled?: boolean;
      socraticMode?: boolean;
      locale?: string;
      systemPromptExtra?: string;
    };

    // Verify course exists
    const course = await server.prisma.course.findUnique({ where: { id: courseId } });
    if (!course) return reply.status(404).send({ success: false, message: 'Course not found' });

    // Verify teacher assignment (skip for admin)
    if (request.user.type !== 'admin') {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: request.user.id, courseId } },
      });
      if (!tc) return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
    }

    const config = await server.prisma.aiTutorConfig.upsert({
      where: { courseId },
      create: { courseId, ...body },
      update: body,
    });

    return reply.send({ success: true, data: config });
  });

  // POST /materials/parse-url — Extract content from URL (Google Docs/Slides/webpage)
  server.post('/materials/parse-url', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { url } = request.body as { url?: string };

    if (!url || typeof url !== 'string') {
      return reply.status(400).send({ success: false, message: 'URL is required' });
    }

    try {
      const result = await extractContentFromUrl(url.trim());
      return reply.send({
        success: true,
        data: {
          content: result.content,
          sourceType: result.sourceType,
          title: result.title || null,
        },
      });
    } catch (error: any) {
      const msg = error.message || 'Failed to extract content from URL';
      const isClientError = msg.includes('Invalid URL') ||
                            msg.includes('Cannot access') ||
                            msg.includes('Could not extract') ||
                            msg.includes('not allowed');
      return reply.status(isClientError ? 400 : 500).send({ success: false, message: msg });
    }
  });

  // GET /materials/:courseId — List materials
  server.get('/materials/:courseId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    const materials = await server.prisma.aiTutorMaterial.findMany({
      where: { courseId },
      include: { lesson: { select: { id: true, titleEn: true, titleAz: true, titleRu: true, order: true } } },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    });
    return reply.send({ success: true, data: materials });
  });

  // POST /materials/:courseId — Add material
  server.post('/materials/:courseId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    const { title, content, tags, notes, lessonId, order, sourceUrl } = request.body as {
      title: string;
      content: string;
      tags?: string[];
      notes?: string;
      lessonId?: string;
      order?: number;
      sourceUrl?: string;
    };

    if (!title || !content) {
      return reply.status(400).send({ success: false, message: 'Title and content are required' });
    }

    const material = await server.prisma.aiTutorMaterial.create({
      data: { courseId, lessonId: lessonId || null, title, content, sourceUrl: sourceUrl || null, tags: tags || [], notes, order: order || 0 },
      include: { lesson: { select: { id: true, titleEn: true, titleAz: true, titleRu: true } } },
    });

    return reply.status(201).send({ success: true, data: material });
  });

  // PUT /materials/:id — Update material
  server.put('/materials/:id', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as { title?: string; content?: string; tags?: string[]; notes?: string; lessonId?: string; order?: number; sourceUrl?: string };

    const material = await server.prisma.aiTutorMaterial.update({
      where: { id },
      data: { ...body, lessonId: body.lessonId || null, sourceUrl: body.sourceUrl !== undefined ? (body.sourceUrl || null) : undefined },
      include: { lesson: { select: { id: true, titleEn: true, titleAz: true, titleRu: true } } },
    });

    return reply.send({ success: true, data: material });
  });

  // DELETE /materials/:id — Delete material
  server.delete('/materials/:id', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    await server.prisma.aiTutorMaterial.delete({ where: { id } });
    return reply.send({ success: true });
  });

  // GET /feedback/:courseId — Student feedback summary
  server.get('/feedback/:courseId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    if (!(await hasCourseAccess(server, request.user, courseId))) {
      return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
    }

    const sessions = await server.prisma.aiChatSession.findMany({
      where: { courseId, student: { isTest: false } },
      include: {
        feedback: true,
        student: { select: { id: true, name: true } },
      },
    });

    const allFeedback = sessions.flatMap(s =>
      s.feedback.map(f => ({
        ...f,
        studentName: s.student.name,
        studentId: s.student.id,
      }))
    );

    const thumbsUp = allFeedback.filter(f => f.rating === 1).length;
    const thumbsDown = allFeedback.filter(f => f.rating === -1).length;

    return reply.send({
      success: true,
      data: {
        totalFeedback: allFeedback.length,
        thumbsUp,
        thumbsDown,
        satisfactionRate: allFeedback.length > 0 ? Math.round((thumbsUp / allFeedback.length) * 100) : 0,
        recentNegative: allFeedback
          .filter(f => f.rating === -1 && f.comment)
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
          .slice(0, 10),
        totalSessions: sessions.length,
        totalMessages: sessions.reduce((sum, s) => sum + s.messageCount, 0),
      },
    });
  });

  // ============================================================
  // STUDENT: Chat, Profile, Feedback
  // ============================================================

  // GET /check/:courseId — Is AI tutor enabled?
  server.get('/check/:courseId', { preHandler: [studentAuth] }, async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    const config = await server.prisma.aiTutorConfig.findUnique({ where: { courseId } });
    return reply.send({ success: true, data: { enabled: config?.isEnabled ?? false } });
  });

  // GET /profile — Get student AI profile
  server.get('/profile', { preHandler: [studentAuth] }, async (request, reply) => {
    const profile = await server.prisma.studentAiProfile.findUnique({
      where: { studentId: request.user.id },
    });
    return reply.send({ success: true, data: profile });
  });

  // POST /profile/survey — Save survey answers
  server.post('/profile/survey', { preHandler: [studentAuth] }, async (request, reply) => {
    const body = request.body as {
      interests?: string[];
      learningStyle?: string;
      personality?: string;
      motivation?: string;
      preferredPace?: string;
    };

    const profile = await server.prisma.studentAiProfile.upsert({
      where: { studentId: request.user.id },
      create: {
        studentId: request.user.id,
        ...body,
        surveyCompleted: true,
        lastSurveyAt: new Date(),
      },
      update: {
        ...body,
        surveyCompleted: true,
        lastSurveyAt: new Date(),
      },
    });

    // Award XP for completing survey
    try {
      await awardXP(request.user.id, 3, 'ai_survey_completed', profile.id);
    } catch {}

    return reply.send({ success: true, data: profile });
  });

  // GET /history/:courseId — Chat history (what the student sees: messages after their last "clear")
  // Feedback messageIndex is relative to the returned list (the server stores absolute indexes).
  server.get('/history/:courseId', { preHandler: [studentAuth] }, async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    // Read-only "view as student": full AI conversations stay SUPER_ADMIN-only (as in the insights panels)
    if (request.user.viewAs && request.user.viewAs.byRole !== 'SUPER_ADMIN') {
      return reply.send({ success: true, data: { messages: [], feedback: [], hiddenInViewAs: true } });
    }
    const session = await server.prisma.aiChatSession.findUnique({
      where: { studentId_courseId: { studentId: request.user.id, courseId } },
      include: { feedback: true },
    });
    if (!session) return reply.send({ success: true, data: { messages: [], feedback: [] } });
    const offset = session.clearedIndex || 0;
    const all = Array.isArray(session.messages) ? (session.messages as any[]) : [];
    return reply.send({
      success: true,
      data: {
        sessionId: session.id,
        messages: all.slice(offset),
        feedback: session.feedback
          .filter((f) => f.messageIndex >= offset)
          .map((f) => ({ ...f, messageIndex: f.messageIndex - offset })),
      },
    });
  });

  // DELETE /history/:courseId — "Clear chat": hides the conversation from the student and from the
  // model context. Nothing is deleted — the full log (AiChatMessage) stays for review.
  server.delete('/history/:courseId', { preHandler: [studentAuth] }, async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    const session = await server.prisma.aiChatSession.findUnique({
      where: { studentId_courseId: { studentId: request.user.id, courseId } },
    });
    if (session) {
      const len = Array.isArray(session.messages) ? (session.messages as any[]).length : 0;
      await server.prisma.aiChatSession.update({
        where: { id: session.id },
        data: { clearedAt: new Date(), clearedIndex: len },
      });
      logServerEvent(server.prisma, request, { type: 'ai_chat_clear', courseId, meta: { hiddenMessages: len - (session.clearedIndex || 0) } });
    }
    return reply.send({ success: true });
  });

  // POST /feedback — Submit thumbs up/down
  server.post('/feedback', { preHandler: [studentAuth] }, async (request, reply) => {
    const { sessionId, messageIndex, rating, comment } = request.body as {
      sessionId: string;
      messageIndex: number;
      rating: number;
      comment?: string;
    };

    if (![1, -1].includes(rating)) {
      return reply.status(400).send({ success: false, message: 'Rating must be 1 or -1' });
    }

    // Verify session belongs to this student
    const session = await server.prisma.aiChatSession.findUnique({ where: { id: sessionId } });
    if (!session || session.studentId !== request.user.id) {
      return reply.status(403).send({ success: false, message: 'Invalid session' });
    }

    // The client counts messages from the last "clear"; store the absolute index.
    const absIndex = Number(messageIndex) + (session.clearedIndex || 0);
    const feedback = await server.prisma.aiFeedback.upsert({
      where: { sessionId_messageIndex: { sessionId, messageIndex: absIndex } },
      create: { sessionId, studentId: request.user.id, messageIndex: absIndex, rating, comment },
      update: { rating, comment },
    });

    // Award XP for feedback
    try {
      await awardXP(request.user.id, 2, 'ai_feedback', feedback.id);
    } catch {}

    return reply.send({ success: true, data: feedback });
  });

  // POST /chat/:courseId — Main chat (streaming)
  server.post('/chat/:courseId', {
    preHandler: [studentAuth],
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    const { message, lessonId, assignmentId, uiLocale, testModel: rawTestModel } = request.body as {
      message: string;
      lessonId?: string;
      assignmentId?: string;
      uiLocale?: string;
      /** LOCAL TESTING ONLY: opus | sonnet | haiku — ignored unless the claude-cli provider is active. */
      testModel?: string;
    };
    const testModel = pickTestModel(rawTestModel);

    if (!message || message.trim().length === 0) {
      return reply.status(400).send({ success: false, message: 'Message is required' });
    }
    if (message.length > 4000) {
      return reply.status(400).send({ success: false, message: 'Message too long (max 4000 characters)' });
    }

    // 1. Verify enrollment
    const enrollment = await server.prisma.studentCourse.findUnique({
      where: { studentId_courseId: { studentId: request.user.id, courseId } },
    });
    if (!enrollment) return reply.status(403).send({ success: false, message: 'Not enrolled in this course' });

    // 2. Verify AI tutor is enabled
    const config = await server.prisma.aiTutorConfig.findUnique({ where: { courseId } });
    if (!config?.isEnabled) return reply.status(403).send({ success: false, message: 'AI tutor not enabled for this course' });

    // 3. Load course info
    const course = await server.prisma.course.findUnique({
      where: { id: courseId },
      select: { titleEn: true, titleAz: true, titleRu: true },
    });

    // 3b. Lesson / homework help only for lessons opened for the student's group
    if (lessonId || assignmentId) {
      const access = await studentAccess(server.prisma, request.user.id, courseId);
      if (lessonId && !access.openIds.has(lessonId)) {
        return reply.status(403).send({ success: false, locked: true, message: LOCKED_MESSAGE });
      }
      if (assignmentId) {
        const asg = await server.prisma.assignment.findFirst({ where: { id: assignmentId, courseId }, select: { lessonId: true } });
        if (!asg || !assignmentOpen(asg, access)) {
          return reply.status(403).send({ success: false, locked: true, message: LOCKED_MESSAGE });
        }
      }
    }

    // 4. Load lesson info (if provided)
    let lessonName: string | undefined;
    if (lessonId) {
      const lesson = await server.prisma.lesson.findUnique({
        where: { id: lessonId },
        select: { titleEn: true },
      });
      lessonName = lesson?.titleEn;
    }

    // 5. Load assignment (if homework help)
    let assignmentText: string | undefined;
    if (assignmentId) {
      const assignment = await server.prisma.assignment.findUnique({
        where: { id: assignmentId },
        select: { title: true, description: true },
      });
      assignmentText = assignment ? `${assignment.title}\n${assignment.description || ''}` : undefined;
    }

    // 6. Load materials (course-level + lesson-specific). Without a lesson only course-level
    // materials are used: a full course can hold ~80 lesson texts, far too much for one prompt.
    const rawMaterials = await server.prisma.aiTutorMaterial.findMany({
      where: lessonId
        ? { courseId, OR: [{ lessonId: null }, { lessonId }] }
        : { courseId, lessonId: null },
      orderBy: { order: 'asc' },
    });

    // Hard cap on prompt size; lesson-specific materials go first so they survive the cut.
    const MAX_MATERIAL_CHARS = 60_000;
    rawMaterials.sort((a, b) => Number(!!b.lessonId) - Number(!!a.lessonId));
    let budget = MAX_MATERIAL_CHARS;
    const keptMaterials = rawMaterials.filter((m) => {
      const len = (m.content || '').length;
      if (len > budget) return false;
      budget -= len;
      return true;
    });

    const materials: TutorMaterial[] = keptMaterials.map(m => ({
      title: m.title,
      content: m.content,
      tags: (m.tags as string[]) || undefined,
      notes: m.notes || undefined,
    }));

    // 7. Load student profile
    const aiProfile = await server.prisma.studentAiProfile.findUnique({
      where: { studentId: request.user.id },
    });

    // 8. Load or create session
    let session = await server.prisma.aiChatSession.findUnique({
      where: { studentId_courseId: { studentId: request.user.id, courseId } },
    });

    if (!session) {
      session = await server.prisma.aiChatSession.create({
        data: { studentId: request.user.id, courseId, lessonId, messages: [], messageCount: 0 },
      });
    }

    // 9. Build system prompt
    const systemPrompt = buildTutorSystemPrompt({
      courseName: course?.titleEn || 'Course',
      lessonName,
      materials,
      socraticMode: config.socraticMode,
      locale: config.locale,
      uiLocale,
      messageLocale: detectMessageLocale(message),
      studentProfile: aiProfile ? {
        interests: (aiProfile.interests as string[]) || undefined,
        learningStyle: aiProfile.learningStyle || undefined,
        personality: aiProfile.personality || undefined,
        motivation: aiProfile.motivation || undefined,
        preferredPace: aiProfile.preferredPace || undefined,
        strengths: (aiProfile.strengths as string[]) || undefined,
        weaknesses: (aiProfile.weaknesses as string[]) || undefined,
      } : undefined,
      extraInstructions: config.systemPromptExtra || undefined,
      isHomeworkHelp: !!assignmentId,
      assignmentText,
    });

    // 10. Save the student's question right away (append-only log) — kept even if the answer fails
    const TUTOR_MODEL = testModel ? `claude-cli:${testModel}` : 'claude-opus-5';
    const startedAt = Date.now();
    const studentId = request.user.id;
    const userLog = await server.prisma.aiChatMessage.create({
      data: {
        sessionId: session.id, studentId, courseId,
        lessonId: lessonId || null, assignmentId: assignmentId || null,
        role: 'user', content: message.trim(),
      },
    });
    logServerEvent(server.prisma, request, {
      type: 'ai_message', courseId, lessonId: lessonId || null, assignmentId: assignmentId || null,
      meta: { messageId: userLog.id, length: message.trim().length },
    });
    const logAnswer = (data: { content: string; error?: string; inputTokens?: number; outputTokens?: number }) =>
      server.prisma.aiChatMessage.create({
        data: {
          sessionId: session!.id, studentId, courseId,
          lessonId: lessonId || null, assignmentId: assignmentId || null,
          role: 'assistant', model: TUTOR_MODEL,
          content: data.content, error: data.error || null,
          inputTokens: data.inputTokens ?? null, outputTokens: data.outputTokens ?? null,
        },
      }).catch((err) => server.log.error(err, 'Failed to log AI answer'));

    // 11. Prepare messages history (last 20 after the student's last "clear")
    const existingMessages = ((session.messages as any[]) || []);
    const visibleMessages = existingMessages.slice(session.clearedIndex || 0);
    const userMsg = { role: 'user', content: message.trim(), timestamp: new Date().toISOString() };
    const allMsgs = [...existingMessages, userMsg];
    const trimmed = [...visibleMessages, userMsg].slice(-20);

    // 12. Stream response from Claude
    try {
      const anthropic = getClaudeClient();

      const stream = anthropic.messages.stream({
        model: testModel || TUTOR_MODEL,
        // Opus 5 thinks adaptively by default; medium effort keeps chat replies quick, and the
        // larger budget leaves room for thinking so the visible answer isn't cut off.
        max_tokens: 8000,
        output_config: { effort: 'medium' },
        system: systemPrompt,
        messages: trimmed.map(m => ({
          role: m.role as 'user' | 'assistant',
          content: m.content,
        })),
      });

      // Hijack reply for raw streaming (same pattern as chat.routes.ts)
      reply.hijack();
      // Hijacked replies skip @fastify/cors, so mirror its allow-list (CORS_ORIGINS) here.
      const corsOrigin = corsOriginFor(request.headers.origin);
      reply.raw.writeHead(200, {
        'Content-Type': 'application/x-ndjson',
        'Transfer-Encoding': 'chunked',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': corsOrigin,
        'Access-Control-Allow-Credentials': 'true',
      });

      let fullResponse = '';

      stream.on('text', (text) => {
        fullResponse += text;
        reply.raw.write(JSON.stringify({ token: text }) + '\n');
      });

      let streamFailed = false;
      stream.on('end', async () => {
        if (streamFailed) return;
        // Log the answer (with token usage) in the append-only log
        let usage: { input_tokens?: number; output_tokens?: number } | undefined;
        let stopReason: string | null | undefined;
        try {
          const final = await stream.finalMessage();
          usage = final.usage;
          stopReason = final.stop_reason;
        } catch {}
        await logAnswer({
          content: fullResponse,
          error: stopReason === 'refusal' ? 'refusal' : undefined,
          inputTokens: usage?.input_tokens, outputTokens: usage?.output_tokens,
        });

        // Save to session
        const assistantMsg = { role: 'assistant', content: fullResponse, timestamp: new Date().toISOString() };
        const updatedMessages = [...allMsgs, assistantMsg];

        try {
          await server.prisma.aiChatSession.update({
            where: { id: session!.id },
            data: {
              messages: updatedMessages,
              messageCount: updatedMessages.length,
              lessonId: lessonId || session!.lessonId,
            },
          });

          // Award XP (cap at 50/day/course)
          const today = new Date();
          today.setHours(0, 0, 0, 0);
          const todayXP = await server.prisma.xPTransaction.count({
            where: {
              studentId: request.user.id,
              reason: 'ai_tutor_question',
              sourceId: courseId,
              createdAt: { gte: today },
            },
          });
          if (todayXP < 10) { // 10 questions × 5 XP = 50 cap
            await awardXP(request.user.id, 5, 'ai_tutor_question', courseId);
          }
        } catch (saveErr) {
          server.log.error(saveErr, 'Failed to save chat session or award XP');
        }

        reply.raw.end(JSON.stringify({
          done: true, sessionId: session!.id,
          // Local model comparison (claude-cli only): which model answered and how long it took.
          ...(testModel ? { testModel, ms: Date.now() - startedAt } : {}),
        }) + '\n');
      });

      stream.on('error', (error) => {
        streamFailed = true;
        server.log.error(error, 'AI Tutor streaming error');
        logAnswer({ content: fullResponse, error: String((error as any)?.message || error).slice(0, 1000) });
        reply.raw.end(JSON.stringify({ error: 'AI service error. Please try again.' }) + '\n');
      });

    } catch (error: any) {
      server.log.error(error, 'AI Tutor error');
      await logAnswer({ content: '', error: String(error?.message || error).slice(0, 1000) });
      if (reply.raw.headersSent) {
        reply.raw.end(JSON.stringify({ error: 'AI service error' }) + '\n');
      } else {
        return reply.status(500).send({ success: false, message: 'AI service error. Please try again.' });
      }
    }
  });

  // NOTE: /help-homework removed — frontend calls /chat/:courseId with assignmentId directly

  // ============================================================
  // QUIZ GENERATION
  // ============================================================

  // POST /generate-quiz/:courseId/:lessonId — AI generates quiz
  server.post('/generate-quiz/:courseId/:lessonId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    if (isAiOffloadHeavy()) return reply.status(403).send(AI_RUN_LOCALLY_BODY);
    const { courseId, lessonId } = request.params as { courseId: string; lessonId: string };
    const body = (request.body || {}) as { questionCount?: number; locale?: string; testModel?: string };
    const questionCount = body.questionCount ?? 8;

    // Teachers may only generate quizzes for their own courses
    if (request.user.type !== 'admin') {
      const tc = await server.prisma.teacherCourse.findUnique({
        where: { teacherId_courseId: { teacherId: request.user.id, courseId } },
      });
      if (!tc) return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
    }

    // Load lesson
    const lesson = await server.prisma.lesson.findFirst({ where: { id: lessonId, courseId } });
    if (!lesson) return reply.status(404).send({ success: false, message: 'Lesson not found' });

    // Quiz language: explicit request > course AI-tutor setting > Russian
    const tutorConfig = await server.prisma.aiTutorConfig.findUnique({ where: { courseId } });
    const locale = body.locale || tutorConfig?.locale || 'ru';
    const lessonTitle =
      (locale === 'az' ? lesson.titleAz : locale === 'en' ? lesson.titleEn : lesson.titleRu) || lesson.titleEn;
    const quizWord = locale === 'az' ? 'Test' : locale === 'en' ? 'Quiz' : 'Квиз';

    // Load materials
    const rawMaterials = await server.prisma.aiTutorMaterial.findMany({
      where: { courseId, OR: [{ lessonId }, { lessonId: null }] },
      orderBy: { order: 'asc' },
    });

    if (rawMaterials.length === 0) {
      return reply.status(400).send({
        success: false,
        message: 'No AI tutor materials found. Please add materials first.',
      });
    }

    const materials: TutorMaterial[] = rawMaterials.map(m => ({
      title: m.title,
      content: m.content,
      tags: (m.tags as string[]) || undefined,
      notes: m.notes || undefined,
    }));

    try {
      const anthropic = getClaudeClient();
      const prompt = buildQuizGenerationPrompt({
        lessonTitle,
        materials,
        questionCount: Math.min(Math.max(questionCount, 3), 15),
        locale,
      });

      // Claude Opus 5 thinks by default; thinking tokens count toward max_tokens, so leave room.
      const response = await anthropic.messages.create({
        model: pickTestModel(body.testModel) || 'claude-opus-5',
        max_tokens: 16000,
        messages: [{ role: 'user', content: prompt }],
      });

      if (response.stop_reason === 'refusal') {
        return reply.status(502).send({ success: false, message: 'The AI declined to generate this quiz. Please try again.' });
      }
      // With thinking on, the first content block is a thinking block — read the text block(s).
      const text = response.content
        .map((b) => (b.type === 'text' ? b.text : ''))
        .join('');

      // Parse JSON from response
      let questions: any[];
      try {
        const jsonMatch = text.match(/\[[\s\S]*\]/);
        if (!jsonMatch) throw new Error('No JSON array found');
        questions = JSON.parse(jsonMatch[0]);
      } catch {
        return reply.status(500).send({ success: false, message: 'Failed to parse AI response. Please try again.' });
      }

      // Create quiz using existing pattern
      const quiz = await server.prisma.quiz.create({
        data: {
          courseId,
          lessonId,
          teacherId: request.user.type === 'admin' ? null : request.user.id,
          title: `${lessonTitle} — ${quizWord}`,
          description:
            locale === 'ru'
              ? `Квиз по уроку «${lessonTitle}». Сгенерирован ИИ по материалам урока и проверен преподавателем.`
              : `Quiz for lesson: ${lessonTitle}`,
          maxAttempts: 3,
          passingScore: 70,
          showResults: true,
          shuffleQuestions: true,
          isPublished: false, // Teacher reviews first
          questions: {
            create: questions.map((q: any, idx: number) => {
              const opts = q.options ? q.options.map((opt: string, i: number) => ({ id: String.fromCharCode(97 + i), text: opt })) : [];
              // Map correctAnswer text to option IDs
              const rawAnswers = Array.isArray(q.correctAnswer) ? q.correctAnswer : [q.correctAnswer];
              const correctIds = rawAnswers.map((ans: string) => {
                // If already an ID (a, b, c, d...), use as-is
                if (/^[a-z]$/.test(ans)) return ans;
                // Otherwise find matching option by text
                const match = opts.find((o: { id: string; text: string }) =>
                  o.text.toLowerCase().trim() === String(ans).toLowerCase().trim()
                );
                return match ? match.id : ans;
              });
              return {
                type: q.type || 'MULTIPLE_CHOICE',
                question: q.question,
                options: opts,
                correctAnswer: correctIds,
                points: q.points || 10,
                explanation: q.explanation || null,
                order: idx,
              };
            }),
          },
        },
        include: { questions: { orderBy: { order: 'asc' } } },
      });

      return reply.status(201).send({ success: true, data: quiz });
    } catch (error: any) {
      server.log.error(error, 'Quiz generation error');
      return reply.status(500).send({ success: false, message: 'Failed to generate quiz. Please try again.' });
    }
  });

  // ============================================================
  // ANALYTICS — IMPORTANT: literal routes BEFORE parameterized
  // ============================================================

  // GET /analytics/overview — Overall AI stats (admin only)
  // MUST be registered BEFORE /analytics/:courseId to avoid "overview" matching as courseId
  server.get('/analytics/overview', { preHandler: [adminAuth] }, async (request, reply) => {
    const [
      totalSessions,
      totalMessages,
      totalFeedback,
      positiveFeedback,
      totalQuizzesGenerated,
      courseConfigs,
    ] = await Promise.all([
      server.prisma.aiChatSession.count({ where: { student: { isTest: false } } }),
      server.prisma.aiChatSession.aggregate({ where: { student: { isTest: false } }, _sum: { messageCount: true } }),
      server.prisma.aiFeedback.count({ where: { session: { student: { isTest: false } } } }),
      server.prisma.aiFeedback.count({ where: { rating: 1, session: { student: { isTest: false } } } }),
      server.prisma.quiz.count({ where: { title: { contains: 'AI Quiz' } } }),
      server.prisma.aiTutorConfig.findMany({
        where: { isEnabled: true },
        include: {
          course: {
            select: {
              id: true, titleEn: true, titleAz: true, titleRu: true,
              _count: { select: { students: { where: { student: { isTest: false } } } } },
            },
          },
        },
      }),
    ]);

    return reply.send({
      success: true,
      data: {
        totalSessions,
        totalMessages: totalMessages._sum.messageCount || 0,
        totalFeedback,
        satisfactionRate: totalFeedback > 0 ? Math.round((positiveFeedback / totalFeedback) * 100) : 0,
        totalQuizzesGenerated,
        enabledCourses: courseConfigs.map(c => ({
          courseId: c.course.id,
          courseName: c.course.titleEn,
          studentCount: c.course._count.students,
        })),
      },
    });
  });

  // GET /analytics/:courseId/class-overview — Class overview
  // MUST be registered BEFORE /analytics/:courseId/:studentId to avoid "class-overview" matching as studentId
  server.get('/analytics/:courseId/class-overview', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    if (!(await hasCourseAccess(server, request.user, courseId))) {
      return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
    }

    // Get latest snapshots per student
    const snapshots = await server.prisma.aiAnalyticsSnapshot.findMany({
      where: { courseId, student: { isTest: false } },
      include: { student: { select: { id: true, name: true, xpTotal: true } } },
      orderBy: { createdAt: 'desc' },
    });

    // Deduplicate: keep only the latest per student
    const seen = new Set<string>();
    const latest = snapshots.filter(s => {
      if (seen.has(s.studentId)) return false;
      seen.add(s.studentId);
      return true;
    });

    // Aggregate weaknesses
    const weaknessMap = new Map<string, number>();
    for (const s of latest) {
      for (const w of (s.weaknesses as string[])) {
        weaknessMap.set(w, (weaknessMap.get(w) || 0) + 1);
      }
    }
    const topWeaknesses = [...weaknessMap.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([topic, count]) => ({ topic, count }));

    // Students at risk
    const atRisk = latest
      .filter(s => s.engagement === 'struggling' || (s.overallScore !== null && s.overallScore < 40))
      .map(s => ({ studentId: s.studentId, name: s.student.name, score: s.overallScore, engagement: s.engagement }));

    // Excelling students
    const excelling = latest
      .filter(s => s.engagement === 'excelling' || (s.overallScore !== null && s.overallScore >= 85))
      .map(s => ({ studentId: s.studentId, name: s.student.name, score: s.overallScore }));

    return reply.send({
      success: true,
      data: {
        totalStudents: latest.length,
        avgScore: latest.length > 0
          ? Math.round(latest.reduce((sum, s) => sum + (s.overallScore || 0), 0) / latest.length)
          : 0,
        topWeaknesses,
        atRisk,
        excelling,
        engagementDistribution: {
          active: latest.filter(s => s.engagement === 'active').length,
          passive: latest.filter(s => s.engagement === 'passive').length,
          struggling: latest.filter(s => s.engagement === 'struggling').length,
          excelling: latest.filter(s => s.engagement === 'excelling').length,
        },
      },
    });
  });

  // GET /analytics/:courseId — All students analytics
  server.get('/analytics/:courseId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    const { period = 'month' } = request.query as { period?: string };
    if (!(await hasCourseAccess(server, request.user, courseId))) {
      return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
    }

    const snapshots = await server.prisma.aiAnalyticsSnapshot.findMany({
      where: { courseId, period, student: { isTest: false } },
      include: { student: { select: { id: true, name: true, email: true, xpTotal: true } } },
      orderBy: { createdAt: 'desc' },
    });

    const full = await isSuperAdmin(server, request.user);
    return reply.send({ success: true, data: snapshots.map((s) => withoutChatQuotes(s, full)) });
  });

  // POST /analytics/:courseId/generate — Generate analytics for all students
  // The students' AI-tutor conversations are fed into the analysis only when a SUPER_ADMIN runs it;
  // for teachers/other admins it uses quiz + assignment results and chat activity counts only.
  server.post('/analytics/:courseId/generate', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    if (isAiOffloadHeavy()) return reply.status(403).send(AI_RUN_LOCALLY_BODY);
    const { courseId } = request.params as { courseId: string };
    const { period = 'week', periodRef, testModel } = (request.body || {}) as { period?: string; periodRef?: string; testModel?: string };
    if (!(await hasCourseAccess(server, request.user, courseId))) {
      return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
    }
    const useChats = await isSuperAdmin(server, request.user);

    const results = await generateCourseAnalytics(server.prisma, {
      courseId, period, periodRef, useChats,
      model: pickTestModel(testModel) || undefined,
      log: { warn: (m) => server.log.warn(m), error: (e, m) => server.log.error(e, m) },
    });

    return reply.send({ success: true, data: results.map((r) => withoutChatQuotes(r, useChats)) });
  });

  // GET /analytics/:courseId/:studentId — Single student analytics
  // MUST be AFTER /analytics/:courseId/class-overview and /analytics/:courseId/generate
  server.get('/analytics/:courseId/:studentId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { courseId, studentId } = request.params as { courseId: string; studentId: string };
    if (!(await hasCourseAccess(server, request.user, courseId))) {
      return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
    }
    const full = await isSuperAdmin(server, request.user);

    const snapshots = await server.prisma.aiAnalyticsSnapshot.findMany({
      where: { courseId, studentId },
      orderBy: { createdAt: 'desc' },
      take: 12, // Last 12 entries
    });

    const profile = await server.prisma.studentAiProfile.findUnique({ where: { studentId } });

    const chatSession = await server.prisma.aiChatSession.findUnique({
      where: { studentId_courseId: { studentId, courseId } },
      select: { messageCount: true, updatedAt: true },
    });

    const questionCount = await server.prisma.aiChatMessage.count({ where: { studentId, courseId, role: 'user' } });

    return reply.send({
      success: true,
      data: {
        snapshots: snapshots.map((s) => withoutChatQuotes(s, full)),
        profile,
        chatActivity: chatSession ? { ...chatSession, questionCount } : { questionCount },
      },
    });
  });
}
