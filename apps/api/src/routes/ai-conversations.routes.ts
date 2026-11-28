import { FastifyInstance } from 'fastify';
import type { Prisma } from '@prisma/client';
import { superAdminAuth, adminOrTeacherAuth, parentAuth } from '../middleware/auth.middleware.js';
import { getClaudeClient } from '../utils/claude.js';
import { logServerEvent } from '../utils/events.js';

/*
 * Saved AI-tutor conversations (AiChatMessage).
 *
 * Access (owner's decision):
 *  - SUPER_ADMIN: full feed, search, CSV export, AI analysis of topics.
 *  - Teachers (own courses) and other admins: only an anonymised per-lesson summary — counts, no texts.
 *  - Parents: read-only feed of their own child, only when SUPER_ADMIN enabled StudentParent.canViewAiChats.
 *  Registered inside aiTutorRoutes → all paths are under /api/ai-tutor.
 */

/** Teacher must be assigned to the course; admins always pass. */
export async function hasCourseAccess(server: FastifyInstance, user: { id: string; type: string }, courseId: string) {
  if (user.type === 'admin') return true;
  if (user.type !== 'teacher') return false;
  const tc = await server.prisma.teacherCourse.findUnique({
    where: { teacherId_courseId: { teacherId: user.id, courseId } },
  });
  return !!tc;
}

/** SUPER_ADMIN check against the database (the JWT role may be stale). */
export async function isSuperAdmin(server: FastifyInstance, user: { id: string; type: string }) {
  if (user.type !== 'admin') return false;
  const u = await server.prisma.user.findUnique({ where: { id: user.id }, select: { role: true, isActive: true } });
  return !!u && u.isActive && u.role === 'SUPER_ADMIN';
}

type FeedQuery = {
  studentId?: string; courseId?: string; lessonId?: string; assignmentId?: string;
  from?: string; to?: string; q?: string; role?: string; page?: string; limit?: string; order?: string;
  /** '1' = include test accounts (Student.isTest); excluded by default unless studentId is given. */
  includeTest?: string;
};

function feedWhere(q: FeedQuery, allowSearch: boolean): Prisma.AiChatMessageWhereInput {
  const where: Prisma.AiChatMessageWhereInput = {};
  if (q.studentId) where.studentId = q.studentId;
  else if (q.includeTest !== '1') where.student = { isTest: false };
  if (q.courseId) where.courseId = q.courseId;
  if (q.lessonId) where.lessonId = q.lessonId === 'none' ? null : q.lessonId;
  if (q.assignmentId) where.assignmentId = q.assignmentId;
  if (q.role === 'user' || q.role === 'assistant') where.role = q.role;
  const createdAt: Prisma.DateTimeFilter = {};
  if (q.from && !isNaN(Date.parse(q.from))) createdAt.gte = new Date(q.from);
  if (q.to && !isNaN(Date.parse(q.to))) {
    const to = new Date(q.to);
    if (/^\d{4}-\d{2}-\d{2}$/.test(q.to)) to.setUTCHours(23, 59, 59, 999);
    createdAt.lte = to;
  }
  if (createdAt.gte || createdAt.lte) where.createdAt = createdAt;
  if (allowSearch && q.q && q.q.trim()) where.content = { contains: q.q.trim().slice(0, 200), mode: 'insensitive' };
  return where;
}

/** Messages with lesson / assignment / course titles and the student's name. */
async function feed(server: FastifyInstance, where: Prisma.AiChatMessageWhereInput, q: FeedQuery, maxLimit = 200) {
  const page = Math.max(1, parseInt(q.page || '1', 10) || 1);
  const limit = Math.min(maxLimit, Math.max(1, parseInt(q.limit || '100', 10) || 100));
  const order = q.order === 'asc' ? 'asc' : 'desc';
  const [rows, total] = await Promise.all([
    server.prisma.aiChatMessage.findMany({
      where,
      orderBy: { createdAt: order },
      skip: (page - 1) * limit,
      take: limit,
      include: {
        student: { select: { id: true, name: true } },
        course: { select: { id: true, titleAz: true, titleRu: true, titleEn: true } },
      },
    }),
    server.prisma.aiChatMessage.count({ where }),
  ]);
  const lessonIds = [...new Set(rows.map((r) => r.lessonId).filter((x): x is string => !!x))];
  const assignmentIds = [...new Set(rows.map((r) => r.assignmentId).filter((x): x is string => !!x))];
  const [lessons, assignments] = await Promise.all([
    lessonIds.length ? server.prisma.lesson.findMany({ where: { id: { in: lessonIds } }, select: { id: true, titleAz: true, titleRu: true, titleEn: true, order: true } }) : [],
    assignmentIds.length ? server.prisma.assignment.findMany({ where: { id: { in: assignmentIds } }, select: { id: true, title: true } }) : [],
  ]);
  const lMap = new Map(lessons.map((l) => [l.id, l]));
  const aMap = new Map(assignments.map((a) => [a.id, a]));
  return {
    data: rows.map((r) => ({
      id: r.id,
      role: r.role,
      content: r.content,
      error: r.error,
      model: r.model,
      inputTokens: r.inputTokens,
      outputTokens: r.outputTokens,
      createdAt: r.createdAt,
      student: r.student,
      course: r.course,
      lesson: r.lessonId ? lMap.get(r.lessonId) || { id: r.lessonId } : null,
      assignment: r.assignmentId ? aMap.get(r.assignmentId) || { id: r.assignmentId } : null,
    })),
    total, page, limit, order, totalPages: Math.ceil(total / limit),
  };
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function aiConversationRoutes(server: FastifyInstance) {
  // ---------------- SUPER_ADMIN ----------------

  // GET /conversations?courseId&studentId&lessonId&from&to&q&page&limit — dialogs grouped by student × course × lesson
  server.get('/conversations', { preHandler: [superAdminAuth] }, async (request, reply) => {
    const q = request.query as FeedQuery;
    const where = feedWhere(q, true);
    const page = Math.max(1, parseInt(q.page || '1', 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(q.limit || '30', 10) || 30));

    const groups = await server.prisma.aiChatMessage.groupBy({
      by: ['studentId', 'courseId', 'lessonId'],
      where,
      _count: { _all: true },
      _max: { createdAt: true },
      _min: { createdAt: true },
      orderBy: { _max: { createdAt: 'desc' } },
    });
    const slice = groups.slice((page - 1) * limit, page * limit);

    const studentIds = [...new Set(slice.map((g) => g.studentId))];
    const courseIds = [...new Set(slice.map((g) => g.courseId))];
    const lessonIds = [...new Set(slice.map((g) => g.lessonId).filter((x): x is string => !!x))];
    const [students, courses, lessons, lastQuestions, errors] = await Promise.all([
      server.prisma.student.findMany({ where: { id: { in: studentIds } }, select: { id: true, name: true, email: true, photo: true } }),
      server.prisma.course.findMany({ where: { id: { in: courseIds } }, select: { id: true, titleAz: true, titleRu: true, titleEn: true } }),
      lessonIds.length ? server.prisma.lesson.findMany({ where: { id: { in: lessonIds } }, select: { id: true, titleAz: true, titleRu: true, titleEn: true } }) : [],
      Promise.all(slice.map((g) => server.prisma.aiChatMessage.findFirst({
        where: { ...where, studentId: g.studentId, courseId: g.courseId, lessonId: g.lessonId, role: 'user' },
        orderBy: { createdAt: 'desc' },
        select: { content: true, createdAt: true },
      }))),
      Promise.all(slice.map((g) => server.prisma.aiChatMessage.count({
        where: { ...where, studentId: g.studentId, courseId: g.courseId, lessonId: g.lessonId, error: { not: null } },
      }))),
    ]);
    const sMap = new Map(students.map((s) => [s.id, s]));
    const cMap = new Map(courses.map((c) => [c.id, c]));
    const lMap = new Map(lessons.map((l) => [l.id, l]));

    return reply.send({
      success: true,
      data: slice.map((g, i) => ({
        student: sMap.get(g.studentId) || { id: g.studentId },
        course: cMap.get(g.courseId) || { id: g.courseId },
        lesson: g.lessonId ? lMap.get(g.lessonId) || { id: g.lessonId } : null,
        messageCount: g._count._all,
        errorCount: errors[i],
        firstAt: g._min.createdAt,
        lastAt: g._max.createdAt,
        lastQuestion: lastQuestions[i]?.content.slice(0, 300) || null,
        lastQuestionAt: lastQuestions[i]?.createdAt || null,
      })),
      total: groups.length, page, limit, totalPages: Math.ceil(groups.length / limit),
    });
  });

  // GET /conversations/messages?studentId&courseId&lessonId&from&to&q&page&limit&order — full message feed
  server.get('/conversations/messages', { preHandler: [superAdminAuth] }, async (request, reply) => {
    const q = request.query as FeedQuery;
    return reply.send({ success: true, ...(await feed(server, feedWhere(q, true), q)) });
  });

  // GET /conversations/export.csv — same filters, up to 20 000 messages
  server.get('/conversations/export.csv', { preHandler: [superAdminAuth] }, async (request, reply) => {
    const q = request.query as FeedQuery;
    const { data } = await feed(server, feedWhere(q, true), { ...q, page: '1', limit: '20000', order: 'asc' }, 20_000);
    const header = ['createdAt', 'student', 'studentId', 'course', 'lesson', 'assignment', 'role', 'content', 'error', 'model', 'inputTokens', 'outputTokens'];
    const lines = [header.join(',')].concat(data.map((m: any) => [
      m.createdAt.toISOString(), m.student?.name, m.student?.id, m.course?.titleRu || m.course?.titleEn,
      m.lesson?.titleRu || m.lesson?.titleEn || '', m.assignment?.title || '', m.role, m.content, m.error,
      m.model, m.inputTokens, m.outputTokens,
    ].map(csvCell).join(',')));
    logServerEvent(server.prisma, request, { type: 'ai_chats_export', courseId: q.courseId || null, meta: { rows: data.length, studentId: q.studentId || '' } });
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', 'attachment; filename="ai-conversations.csv"');
    return reply.send('﻿' + lines.join('\n'));
  });

  // POST /conversations/:courseId/analyze { lessonId?, days? } — AI: topics students ask about most, with examples
  server.post('/conversations/:courseId/analyze', { preHandler: [superAdminAuth] }, async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    const body = (request.body || {}) as { lessonId?: string; days?: number };
    const days = Math.min(365, Math.max(1, Number(body.days) || 30));
    const rows = await server.prisma.aiChatMessage.findMany({
      where: {
        courseId, role: 'user', student: { isTest: false },
        ...(body.lessonId ? { lessonId: body.lessonId } : {}),
        createdAt: { gte: new Date(Date.now() - days * 86400_000) },
      },
      orderBy: { createdAt: 'desc' },
      take: 300,
      select: { content: true, lessonId: true, studentId: true },
    });
    if (rows.length === 0) return reply.send({ success: true, data: { topics: [], questionsAnalyzed: 0 } });

    const lessonIds = [...new Set(rows.map((r) => r.lessonId).filter((x): x is string => !!x))];
    const lessons = lessonIds.length ? await server.prisma.lesson.findMany({ where: { id: { in: lessonIds } }, select: { id: true, titleRu: true, titleEn: true, titleAz: true } }) : [];
    const title = new Map(lessons.map((l) => [l.id, l.titleRu || l.titleEn || l.titleAz]));
    let budget = 40_000;
    const lines: string[] = [];
    for (const r of rows) {
      const text = r.content.replace(/\s+/g, ' ').slice(0, 400);
      if (text.length > budget) break;
      budget -= text.length;
      lines.push(`- [${r.lessonId ? title.get(r.lessonId) || 'lesson' : 'no lesson'}] ${text}`);
    }
    const config = await server.prisma.aiTutorConfig.findUnique({ where: { courseId } });
    const lang = config?.locale === 'az' ? 'Azerbaijani' : config?.locale === 'en' ? 'English' : 'Russian';

    let anthropic;
    try { anthropic = getClaudeClient(); } catch (e: any) {
      return reply.status(503).send({ success: false, message: e.message || 'AI is not configured' });
    }
    const prompt = `Below are students' questions to the course AI tutor (newest first). Group them into the topics
students ask about most / find hardest. Respond in ${lang}.

${lines.join('\n')}

Return ONLY a JSON object:
{"topics":[{"topic":"short topic name","lesson":"lesson title or null","count":5,"why":"one sentence on what is unclear","examples":["up to 3 short verbatim questions"]}]}
Sort by count descending, at most 15 topics.`;
    const response = await anthropic.messages.create({
      model: 'claude-opus-5',
      max_tokens: 12000,
      messages: [{ role: 'user', content: prompt }],
    });
    if (response.stop_reason === 'refusal') {
      return reply.status(502).send({ success: false, message: 'The AI declined this analysis.' });
    }
    // With thinking on, the first block is a thinking block — read the text block(s).
    const text = response.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
    let topics: any[] = [];
    try {
      const m = text.match(/\{[\s\S]*\}/);
      topics = m ? (JSON.parse(m[0]).topics || []) : [];
    } catch {
      return reply.status(502).send({ success: false, message: 'Failed to parse AI response. Please try again.' });
    }
    return reply.send({
      success: true,
      data: {
        topics: Array.isArray(topics) ? topics.slice(0, 15) : [],
        questionsAnalyzed: lines.length,
        students: new Set(rows.map((r) => r.studentId)).size,
        truncated: response.stop_reason === 'max_tokens',
      },
    });
  });

  // GET /parent-access?parentId=|studentId= — parent ↔ child links with the AI-chat access flag
  server.get('/parent-access', { preHandler: [superAdminAuth] }, async (request, reply) => {
    const { parentId, studentId } = request.query as { parentId?: string; studentId?: string };
    if (!parentId && !studentId) return reply.status(400).send({ success: false, message: 'parentId or studentId is required' });
    const links = await server.prisma.studentParent.findMany({
      where: { ...(parentId ? { parentId } : {}), ...(studentId ? { studentId } : {}) },
      select: {
        id: true, parentId: true, studentId: true, relation: true,
        canViewAiChats: true, aiChatsAccessAt: true, aiChatsAccessById: true,
        student: { select: { id: true, name: true } },
        parent: { select: { id: true, nameAz: true, nameRu: true, nameEn: true, email: true } },
      },
    });
    return reply.send({ success: true, data: links });
  });

  // PUT /parent-access { parentId, studentId, canViewAiChats } — grant / revoke (journaled)
  server.put('/parent-access', { preHandler: [superAdminAuth] }, async (request, reply) => {
    const body = (request.body || {}) as { parentId?: string; studentId?: string; canViewAiChats?: boolean };
    if (!body.parentId || !body.studentId || typeof body.canViewAiChats !== 'boolean') {
      return reply.status(400).send({ success: false, message: 'parentId, studentId and canViewAiChats (boolean) are required' });
    }
    const link = await server.prisma.studentParent.findUnique({
      where: { studentId_parentId: { studentId: body.studentId, parentId: body.parentId } },
    });
    if (!link) return reply.status(404).send({ success: false, message: 'This parent is not linked to this student' });
    const updated = await server.prisma.studentParent.update({
      where: { id: link.id },
      data: { canViewAiChats: body.canViewAiChats, aiChatsAccessAt: new Date(), aiChatsAccessById: request.user.id },
      select: { id: true, parentId: true, studentId: true, canViewAiChats: true, aiChatsAccessAt: true, aiChatsAccessById: true },
    });
    logServerEvent(server.prisma, request, {
      type: 'parent_ai_access',
      target: body.canViewAiChats ? 'grant' : 'revoke',
      meta: { parentId: body.parentId, studentId: body.studentId, granted: body.canViewAiChats, previous: link.canViewAiChats },
    });
    return reply.send({ success: true, data: updated });
  });

  // ---------------- Teachers (own courses) / any admin: anonymised summary, no texts ----------------

  // GET /topics/:courseId?days=30 — what students ask about, per lesson (counts only) + AI weak topics (names only)
  server.get('/topics/:courseId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    if (!(await hasCourseAccess(server, request.user, courseId))) {
      return reply.status(403).send({ success: false, message: 'Not assigned to this course' });
    }
    const days = Math.min(365, Math.max(1, parseInt((request.query as any).days || '30', 10) || 30));
    const since = new Date(Date.now() - days * 86400_000);
    const where = { courseId, role: 'user', createdAt: { gte: since }, student: { isTest: false } };

    const [byLesson, studentsByLesson, totalQuestions, students, snapshots] = await Promise.all([
      server.prisma.aiChatMessage.groupBy({ by: ['lessonId'], where, _count: { _all: true }, _max: { createdAt: true } }),
      server.prisma.aiChatMessage.groupBy({ by: ['lessonId', 'studentId'], where }),
      server.prisma.aiChatMessage.count({ where }),
      server.prisma.aiChatMessage.groupBy({ by: ['studentId'], where }),
      server.prisma.aiAnalyticsSnapshot.findMany({
        where: { courseId, student: { isTest: false } }, orderBy: { createdAt: 'desc' }, select: { studentId: true, weaknesses: true, chatActivity: true },
      }),
    ]);
    const lessonIds = byLesson.map((b) => b.lessonId).filter((x): x is string => !!x);
    const lessons = lessonIds.length ? await server.prisma.lesson.findMany({ where: { id: { in: lessonIds } }, select: { id: true, titleAz: true, titleRu: true, titleEn: true, order: true } }) : [];
    const lMap = new Map(lessons.map((l) => [l.id, l]));
    const uniq = new Map<string, number>();
    for (const r of studentsByLesson) uniq.set(r.lessonId || '', (uniq.get(r.lessonId || '') || 0) + 1);

    // Topic names from the latest analysis of each student (no quotes)
    const seen = new Set<string>();
    const topicCounts = new Map<string, number>();
    for (const s of snapshots) {
      if (seen.has(s.studentId)) continue;
      seen.add(s.studentId);
      const ct = (s.chatActivity as any)?.confusingTopics;
      const names = Array.isArray(ct) && ct.length
        ? ct.map((t: any) => (typeof t === 'string' ? t : t?.topic)).filter(Boolean)
        : (Array.isArray(s.weaknesses) ? (s.weaknesses as unknown[]).map(String) : []);
      for (const n of new Set<string>(names)) topicCounts.set(n, (topicCounts.get(n) || 0) + 1);
    }

    return reply.send({
      success: true,
      data: {
        days,
        totalQuestions,
        studentsAsking: students.length,
        lessons: byLesson
          .map((b) => ({
            lessonId: b.lessonId,
            lesson: b.lessonId ? lMap.get(b.lessonId) || null : null,
            questions: b._count._all,
            students: uniq.get(b.lessonId || '') || 0,
            lastAt: b._max.createdAt,
          }))
          .sort((a, b) => b.questions - a.questions),
        weakTopics: [...topicCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([topic, students]) => ({ topic, students })),
      },
    });
  });

  // ---------------- Parents (own child, when granted) ----------------

  // GET /parent/access — which of my children's AI chats I may read
  server.get('/parent/access', { preHandler: [parentAuth] }, async (request, reply) => {
    const links = await server.prisma.studentParent.findMany({
      where: { parentId: request.user.id },
      select: { studentId: true, canViewAiChats: true, student: { select: { name: true } } },
    });
    return reply.send({ success: true, data: links.map((l) => ({ studentId: l.studentId, name: l.student.name, canViewAiChats: l.canViewAiChats })) });
  });

  // GET /parent/children/:studentId/messages?courseId&lessonId&from&to&page — read-only feed, no search/export
  server.get('/parent/children/:studentId/messages', { preHandler: [parentAuth] }, async (request, reply) => {
    const { studentId } = request.params as { studentId: string };
    const link = await server.prisma.studentParent.findUnique({
      where: { studentId_parentId: { studentId, parentId: request.user.id } },
    });
    if (!link) return reply.status(403).send({ success: false, message: 'Not your child' });
    if (!link.canViewAiChats) {
      return reply.status(403).send({ success: false, code: 'AI_CHAT_ACCESS_DISABLED', message: 'Access to AI-tutor conversations is not enabled' });
    }
    const q = request.query as FeedQuery;
    const where = feedWhere({ courseId: q.courseId, lessonId: q.lessonId, from: q.from, to: q.to }, false);
    where.studentId = studentId;
    const result = await feed(server, where, { page: q.page, limit: q.limit, order: q.order }, 100);
    const courses = await server.prisma.studentCourse.findMany({
      where: { studentId },
      select: { course: { select: { id: true, titleAz: true, titleRu: true, titleEn: true } } },
    });
    logServerEvent(server.prisma, request, { type: 'ai_chats_view', meta: { studentId } });
    return reply.send({ success: true, ...result, courses: courses.map((c) => c.course) });
  });
}
