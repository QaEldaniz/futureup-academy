import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { adminOrTeacherAuth, studentAuth, teacherAuth } from '../middleware/auth.middleware.js';
import { isCourseStaff, resolveCourseGroup } from '../utils/live-access.js';
import { assignmentOpen, isLessonOpenForStudent, studentAccess, studentGroupId } from '../utils/lesson-access.js';
import { perUserRateLimit } from '../utils/rate-limit.js';
import { notify } from '../utils/notify.js';
import {
  effectiveBugId,
  effectiveVerdict,
  futuremartConfig,
  groupReleaseKey,
  handoff,
  isFutureMartCourse,
  labCall,
  LabError,
  type LabTeam,
  lessonCode,
  publicLinks,
  RELEASES,
  testAccounts,
  VERDICTS,
} from '../utils/futuremart.js';

/**
 * FutureMart training stand in the LMS (docs/qa-lab/PLAN.md §4):
 *  - SSO hand-off (POST /session) and «Сбросить мои данные» (POST /reset) — student or teacher of the course;
 *  - lesson block info for the student lesson page (GET /lessons/:lessonId);
 *  - task bank of a lesson + «Выдать группе» (teacher/admin);
 *  - bug reports: student submits → lab-api matches against the catalog → verdict + quality;
 *    the teacher reviews, overrides, exports CSV. The catalog (bug ids, match reasons) never reaches students.
 */

const LOCALES = new Set(['az', 'ru', 'en']);

async function studentOrTeacherAuth(request: FastifyRequest, reply: FastifyReply) {
  try {
    await request.jwtVerify();
  } catch {
    return reply.status(401).send({ success: false, message: 'Unauthorized' });
  }
  if (request.user.type === 'student') return studentAuth(request, reply);
  if (request.user.type === 'teacher') return teacherAuth(request, reply);
  return reply.status(403).send({ success: false, message: 'Student or teacher access required' });
}

function labFail(reply: FastifyReply, err: unknown, request: FastifyRequest) {
  if (err instanceof LabError) {
    request.log.warn({ code: err.code, msg: err.message }, 'futuremart call failed');
    // 4xx of lab-api about the request itself (NOT_A_TEAM_MEMBER, TEAM_NOT_FOUND, TEAM_EXISTS…) keep their code.
    const message = err.status < 500 ? err.message : err.status === 503 ? 'FutureMart is not configured' : 'FutureMart is unavailable, try again later';
    return reply.status(err.status).send({ success: false, code: err.code, message });
  }
  throw err;
}

const TEAM_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const teamIdOf = (v: unknown) => (typeof v === 'string' && TEAM_ID_RE.test(v) ? v : null);

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const optStr = (v: unknown, max: number) => {
  const s = str(v, max);
  return s ? s : null;
};

function csvCell(v: unknown) {
  const s = v === null || v === undefined ? '' : String(v);
  // Formula injection guard for spreadsheet apps
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export async function futuremartRoutes(server: FastifyInstance) {
  const prisma = server.prisma;

  /** Who opens the stand for this course, and with which LMS group. null = 403. */
  async function actorFor(request: FastifyRequest, courseId: string, wantedGroup?: unknown) {
    const { id, type } = request.user;
    if (type === 'student') {
      const enr = await prisma.studentCourse.findUnique({ where: { studentId_courseId: { studentId: id, courseId } }, select: { status: true } });
      if (!enr || enr.status === 'DROPPED') return null;
      const st = await prisma.student.findUnique({ where: { id }, select: { name: true } });
      return { role: 'student' as const, name: st?.name || 'Student', groupId: await studentGroupId(prisma, id, courseId) };
    }
    if (type === 'teacher' && (await isCourseStaff(server, request.user, courseId))) {
      const t = await prisma.teacher.findUnique({ where: { id }, select: { nameRu: true, nameAz: true } });
      return { role: 'teacher' as const, name: t?.nameRu || t?.nameAz || 'Teacher', groupId: await resolveCourseGroup(server, courseId, wantedGroup) };
    }
    return null;
  }

  // ---- SSO hand-off ------------------------------------------------------------------------------
  server.post('/session', {
    preHandler: [studentOrTeacherAuth],
    config: { rateLimit: perUserRateLimit(server, 'futuremart-session', 20) },
  }, async (request, reply) => {
    const body = (request.body || {}) as { courseId?: string; locale?: string; groupId?: string; teamId?: string };
    const courseId = str(body.courseId, 64);
    const locale = LOCALES.has(body.locale || '') ? body.locale! : 'az';
    if (!courseId) return reply.status(400).send({ success: false, message: 'courseId is required' });
    if (body.teamId !== undefined && body.teamId !== null && !teamIdOf(body.teamId)) return reply.status(400).send({ success: false, message: 'Invalid teamId' });
    if (!(await isFutureMartCourse(prisma, courseId))) return reply.status(404).send({ success: false, code: 'FUTUREMART_NOT_ENABLED', message: 'FutureMart is not enabled for this course' });
    const actor = await actorFor(request, courseId, body.groupId);
    if (!actor) return reply.status(403).send({ success: false, message: 'Not enrolled in this course' });
    try {
      // teamId → the shared team sandbox; lab-api checks that the student is a member of that team of their group.
      const r = await handoff({ lmsUserId: request.user.id, role: actor.role, displayName: actor.name, courseId, groupId: actor.groupId, teamId: teamIdOf(body.teamId) });
      const links = publicLinks(locale);
      const q = `?tenant=${encodeURIComponent(r.tenantToken)}`;
      return reply.send({
        success: true,
        data: {
          url: `${links.stageUrl}${q}`, prodUrl: `${links.prodUrl}${q}`, docsUrl: links.docsUrl, release: r.tenant.release, expiresIn: r.expiresIn,
          team: r.team ? { id: r.team.id, name: r.team.name, release: r.team.release } : null,
        },
      });
    } catch (err) {
      return labFail(reply, err, request);
    }
  });

  // ---- «Сбросить мои данные» ------------------------------------------------------------------------
  server.post('/reset', {
    preHandler: [studentOrTeacherAuth],
    config: { rateLimit: perUserRateLimit(server, 'futuremart-reset', 5) },
  }, async (request, reply) => {
    const body = (request.body || {}) as { courseId?: string; groupId?: string; teamId?: string };
    const courseId = str(body.courseId, 64);
    if (!courseId || !(await isFutureMartCourse(prisma, courseId))) return reply.status(404).send({ success: false, message: 'FutureMart is not enabled for this course' });
    if (body.teamId !== undefined && body.teamId !== null && !teamIdOf(body.teamId)) return reply.status(400).send({ success: false, message: 'Invalid teamId' });
    const actor = await actorFor(request, courseId, body.groupId);
    if (!actor) return reply.status(403).send({ success: false, message: 'Not enrolled in this course' });
    try {
      // With teamId a member resets the shared team sandbox (the selector «Команда: …» in the block).
      const r = await handoff({ lmsUserId: request.user.id, role: actor.role, displayName: actor.name, courseId, groupId: actor.groupId, teamId: teamIdOf(body.teamId) });
      const reset = await labCall<{ ok: boolean; ms: number; products: number }>('/reset', {}, { tenantToken: r.tenantToken, signed: false });
      return reply.send({ success: true, data: { ok: reset.ok, ms: reset.ms } });
    } catch (err) {
      return labFail(reply, err, request);
    }
  });

  // ---- lesson block (student / teacher) ------------------------------------------------------------
  server.get('/lessons/:lessonId', { preHandler: [studentOrTeacherAuth] }, async (request, reply) => {
    const { lessonId } = request.params as { lessonId: string };
    const lesson = await prisma.lesson.findUnique({ where: { id: lessonId }, select: { id: true, courseId: true, teacherGuide: true, _count: { select: { taskTemplates: true } } } });
    if (!lesson) return reply.status(404).send({ success: false, message: 'Lesson not found' });
    const { id, type } = request.user;
    const allowed = type === 'student'
      ? await isLessonOpenForStudent(prisma, id, lesson.courseId, lesson.id)
      : await isCourseStaff(server, request.user, lesson.courseId);
    if (!allowed) return reply.status(403).send({ success: false, message: 'Access denied' });
    const enabled = lesson._count.taskTemplates > 0 && (await isFutureMartCourse(prisma, lesson.courseId));
    const locale = LOCALES.has((request.query as any)?.locale) ? (request.query as any).locale : 'az';
    return reply.send({
      success: true,
      data: { enabled, configured: futuremartConfig().enabled, code: lessonCode(lesson.teacherGuide), courseId: lesson.courseId, ...(enabled ? { docsUrl: publicLinks(locale).docsUrl } : {}) },
    });
  });

  // ---- task bank (teacher / admin) ----------------------------------------------------------------
  async function staffLesson(request: FastifyRequest, reply: FastifyReply, lessonId: string) {
    const lesson = await prisma.lesson.findUnique({ where: { id: lessonId }, select: { id: true, courseId: true, teacherGuide: true } });
    if (!lesson) {
      reply.status(404).send({ success: false, message: 'Lesson not found' });
      return null;
    }
    if (!(await isCourseStaff(server, request.user, lesson.courseId))) {
      reply.status(403).send({ success: false, message: 'Access denied' });
      return null;
    }
    return lesson;
  }

  server.get('/lessons/:lessonId/tasks', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const lesson = await staffLesson(request, reply, (request.params as { lessonId: string }).lessonId);
    if (!lesson) return reply;
    const templates = await prisma.lessonTaskTemplate.findMany({
      where: { lessonId: lesson.id },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      include: { assignment: { select: { id: true, title: true, createdAt: true, isActive: true } } },
    });
    const groups = await prisma.group.findMany({ where: { courseId: lesson.courseId, isDefault: false }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true } });
    const releases = await prisma.siteSetting.findMany({ where: { key: { in: groups.map((g) => groupReleaseKey(g.id)) } } });
    const relBy = new Map(releases.map((r) => [r.key, r.value]));
    return reply.send({
      success: true,
      data: {
        code: lessonCode(lesson.teacherGuide),
        enabled: await isFutureMartCourse(prisma, lesson.courseId),
        configured: futuremartConfig().enabled,
        links: publicLinks('ru'),
        releases: RELEASES,
        groups: groups.map((g) => ({ ...g, release: relBy.get(groupReleaseKey(g.id)) || '1.0' })),
        templates: templates.map((t) => ({
          id: t.id, level: t.level, title: t.title, description: t.description, estimatedMinutes: t.estimatedMinutes, check: t.check,
          issued: t.assignment ? { id: t.assignment.id, title: t.assignment.title, at: t.assignment.createdAt } : null,
        })),
      },
    });
  });

  // «Выдать группе»: one Assignment per template, linked to the lesson (visible to a group once the lesson is open for it)
  server.post('/lessons/:lessonId/tasks/:templateId/issue', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { lessonId, templateId } = request.params as { lessonId: string; templateId: string };
    const lesson = await staffLesson(request, reply, lessonId);
    if (!lesson) return reply;
    const tpl = await prisma.lessonTaskTemplate.findFirst({ where: { id: templateId, lessonId }, include: { assignment: { select: { id: true, title: true } } } });
    if (!tpl) return reply.status(404).send({ success: false, message: 'Task not found' });
    if (tpl.assignment) return reply.status(409).send({ success: false, code: 'ALREADY_ISSUED', message: 'Already issued', data: tpl.assignment });

    const code = lessonCode(lesson.teacherGuide);
    const isAdmin = request.user.type === 'admin';
    let assignment;
    try {
      assignment = await prisma.assignment.create({
        data: {
          courseId: lesson.courseId,
          lessonId: lesson.id,
          teacherId: isAdmin ? null : request.user.id,
          title: `${code ? `${code} · ` : ''}${tpl.title}`.slice(0, 250),
          description: tpl.description,
          maxScore: 100,
          taskTemplateId: tpl.id,
          // extra work from the task bank: «Доп.» by default (the teacher can make it required in the form)
          isOptional: true,
        },
        select: { id: true, title: true, lessonId: true, createdAt: true, isOptional: true },
      });
    } catch (err: any) {
      if (err?.code === 'P2002') {
        const existing = await prisma.assignment.findUnique({ where: { taskTemplateId: tpl.id }, select: { id: true, title: true } });
        return reply.status(409).send({ success: false, code: 'ALREADY_ISSUED', message: 'Already issued', data: existing });
      }
      throw err;
    }

    // In-app notification to the students who can already see it (lesson open for their group)
    const enrollments = await prisma.studentCourse.findMany({ where: { courseId: lesson.courseId, status: 'ACTIVE' }, select: { studentId: true } });
    const recipients: Array<{ userId: string; userType: 'student' }> = [];
    for (const e of enrollments) {
      if (assignmentOpen(assignment, await studentAccess(prisma, e.studentId, lesson.courseId))) recipients.push({ userId: e.studentId, userType: 'student' });
    }
    if (recipients.length) {
      await notify(prisma, {
        recipients,
        type: 'NEW_ASSIGNMENT',
        title: 'New Assignment',
        message: `New assignment "${assignment.title}" has been posted`,
        link: `/lms/student/courses/${lesson.courseId}/assignments?assignment=${assignment.id}`,
        push: { key: 'NEW_ASSIGNMENT', params: { title: assignment.title } },
      }).catch((err) => request.log.warn({ err }, 'futuremart issue notify failed'));
    }
    return reply.status(201).send({ success: true, data: assignment });
  });

  // Release of a group on the stand (all sandboxes of the group follow it)
  server.post('/groups/:groupId/release', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { groupId } = request.params as { groupId: string };
    const release = (request.body as { release?: string } | null)?.release;
    if (!release || !(RELEASES as readonly string[]).includes(release)) return reply.status(400).send({ success: false, message: `release must be one of ${RELEASES.join(', ')}` });
    const group = await prisma.group.findFirst({ where: { id: groupId, isDefault: false }, select: { id: true, courseId: true } });
    if (!group) return reply.status(404).send({ success: false, message: 'Group not found' });
    if (!(await isCourseStaff(server, request.user, group.courseId))) return reply.status(403).send({ success: false, message: 'Access denied' });
    try {
      const r = await labCall<{ release: string; tenantsMoved: number }>('/groups/release', { groupId, release });
      await prisma.siteSetting.upsert({ where: { key: groupReleaseKey(groupId) }, update: { value: r.release }, create: { key: groupReleaseKey(groupId), value: r.release } });
      return reply.send({ success: true, data: { groupId, release: r.release, tenantsMoved: r.tenantsMoved } });
    } catch (err) {
      return labFail(reply, err, request);
    }
  });

  /** Real (non-default) group the caller teaches / administers; replies 404/403 itself and returns null. */
  async function staffGroup(request: FastifyRequest, reply: FastifyReply, groupId: string) {
    const group = await prisma.group.findFirst({ where: { id: groupId, isDefault: false }, select: { id: true, name: true, courseId: true } });
    if (!group) {
      reply.status(404).send({ success: false, message: 'Group not found' });
      return null;
    }
    if (!(await isCourseStaff(server, request.user, group.courseId))) {
      reply.status(403).send({ success: false, message: 'Access denied' });
      return null;
    }
    if (!(await isFutureMartCourse(prisma, group.courseId))) {
      reply.status(404).send({ success: false, code: 'FUTUREMART_NOT_ENABLED', message: 'FutureMart is not enabled for this course' });
      return null;
    }
    return group;
  }

  /** Students of the group (enrollment not dropped) — the pool of team members. */
  async function groupStudents(courseId: string, groupId: string) {
    const rows = await prisma.studentCourse.findMany({
      where: { courseId, groupId, status: { not: 'DROPPED' } },
      select: { student: { select: { id: true, name: true } } },
    });
    return rows.map((r) => r.student).sort((a, b) => a.name.localeCompare(b.name));
  }

  // «Сбросить данные группы»: every sandbox of the group on the stand (students, teacher, teams) is re-seeded.
  server.post('/groups/:groupId/reset', {
    preHandler: [adminOrTeacherAuth],
    config: { rateLimit: perUserRateLimit(server, 'futuremart-group-reset', 3) },
  }, async (request, reply) => {
    const group = await staffGroup(request, reply, (request.params as { groupId: string }).groupId);
    if (!group) return reply;
    const includeTeams = (request.body as { includeTeams?: unknown } | null)?.includeTeams !== false;
    try {
      // Seeding is sequential on the stand (~0.1–0.3 s per sandbox) — allow up to a minute for a big group.
      const r = await labCall<{ tenantsReset: number; teamsReset: number; ms: number }>('/groups/reset', { groupId: group.id, includeTeams }, { timeoutMs: 60_000 });
      request.log.info({ groupId: group.id, tenantsReset: r.tenantsReset, by: request.user.id }, 'futuremart group reset');
      return reply.send({ success: true, data: { groupId: group.id, tenantsReset: r.tenantsReset, teamsReset: r.teamsReset, ms: r.ms } });
    } catch (err) {
      return labFail(reply, err, request);
    }
  });

  // ---- team sandboxes (teacher) ------------------------------------------------------------------
  server.get('/groups/:groupId/teams', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const group = await staffGroup(request, reply, (request.params as { groupId: string }).groupId);
    if (!group) return reply;
    const students = await groupStudents(group.courseId, group.id);
    try {
      const r = await labCall<{ teams: LabTeam[] }>('/teams/list', { groupId: group.id });
      const nameOf = new Map(students.map((s) => [s.id, s.name]));
      return reply.send({
        success: true,
        data: {
          group: { id: group.id, name: group.name },
          releases: RELEASES,
          students,
          teams: r.teams.map((t) => ({ ...t, members: t.memberIds.map((id) => ({ id, name: nameOf.get(id) ?? null })) })),
        },
      });
    } catch (err) {
      return labFail(reply, err, request);
    }
  });

  /** Validates name / release / members of a team body; replies 400 itself and returns null. */
  async function teamInput(reply: FastifyReply, group: { id: string; courseId: string }, b: Record<string, unknown>, partial: boolean) {
    const out: { name?: string; release?: string; memberIds?: string[] } = {};
    if (!partial || b.name !== undefined) {
      const name = str(b.name, 61);
      if (!name || name.length > 60) {
        reply.status(400).send({ success: false, code: 'VALIDATION', message: 'name is required (1–60 characters)' });
        return null;
      }
      out.name = name;
    }
    if (!partial || b.release !== undefined) {
      if (typeof b.release !== 'string' || !(RELEASES as readonly string[]).includes(b.release)) {
        reply.status(400).send({ success: false, code: 'VALIDATION', message: `release must be one of ${RELEASES.join(', ')}` });
        return null;
      }
      out.release = b.release;
    }
    if (b.memberIds !== undefined || !partial) {
      const raw = b.memberIds ?? [];
      if (!Array.isArray(raw) || raw.length > 50 || raw.some((x) => typeof x !== 'string')) {
        reply.status(400).send({ success: false, code: 'VALIDATION', message: 'memberIds must be an array of student ids' });
        return null;
      }
      const ids = [...new Set(raw as string[])];
      const allowed = new Set((await groupStudents(group.courseId, group.id)).map((s) => s.id));
      const foreign = ids.filter((id) => !allowed.has(id));
      if (foreign.length) {
        reply.status(400).send({ success: false, code: 'NOT_IN_GROUP', message: 'Every member must be a student of this group' });
        return null;
      }
      out.memberIds = ids;
    }
    return out;
  }

  server.post('/groups/:groupId/teams', {
    preHandler: [adminOrTeacherAuth],
    config: { rateLimit: perUserRateLimit(server, 'futuremart-teams', 20) },
  }, async (request, reply) => {
    const group = await staffGroup(request, reply, (request.params as { groupId: string }).groupId);
    if (!group) return reply;
    const input = await teamInput(reply, group, (request.body || {}) as Record<string, unknown>, false);
    if (!input) return reply;
    try {
      const r = await labCall<{ team: LabTeam }>('/teams/create', { groupId: group.id, ...input }, { timeoutMs: 30_000 });
      return reply.status(201).send({ success: true, data: r.team });
    } catch (err) {
      return labFail(reply, err, request);
    }
  });

  server.patch('/groups/:groupId/teams/:teamId', {
    preHandler: [adminOrTeacherAuth],
    config: { rateLimit: perUserRateLimit(server, 'futuremart-teams', 20) },
  }, async (request, reply) => {
    const { groupId, teamId } = request.params as { groupId: string; teamId: string };
    if (!teamIdOf(teamId)) return reply.status(400).send({ success: false, message: 'Invalid teamId' });
    const group = await staffGroup(request, reply, groupId);
    if (!group) return reply;
    const input = await teamInput(reply, group, (request.body || {}) as Record<string, unknown>, true);
    if (!input) return reply;
    if (!Object.keys(input).length) return reply.status(400).send({ success: false, code: 'VALIDATION', message: 'Nothing to change' });
    try {
      const r = await labCall<{ team: LabTeam }>('/teams/update', { groupId: group.id, teamId, ...input });
      return reply.send({ success: true, data: r.team });
    } catch (err) {
      return labFail(reply, err, request);
    }
  });

  server.delete('/groups/:groupId/teams/:teamId', {
    preHandler: [adminOrTeacherAuth],
    config: { rateLimit: perUserRateLimit(server, 'futuremart-teams', 20) },
  }, async (request, reply) => {
    const { groupId, teamId } = request.params as { groupId: string; teamId: string };
    if (!teamIdOf(teamId)) return reply.status(400).send({ success: false, message: 'Invalid teamId' });
    const group = await staffGroup(request, reply, groupId);
    if (!group) return reply;
    try {
      await labCall('/teams/delete', { groupId: group.id, teamId });
      return reply.send({ success: true, data: { teamId } });
    } catch (err) {
      return labFail(reply, err, request);
    }
  });

  // ---- student: my teams (selector «Моя песочница / Команда: …») -----------------------------------
  server.get('/teams/my', { preHandler: [studentAuth] }, async (request, reply) => {
    const courseId = str((request.query as { courseId?: string }).courseId, 64);
    if (!courseId) return reply.status(400).send({ success: false, message: 'courseId is required' });
    if (!(await isFutureMartCourse(prisma, courseId))) return reply.send({ success: true, data: [] });
    const enr = await prisma.studentCourse.findUnique({ where: { studentId_courseId: { studentId: request.user.id, courseId } }, select: { status: true } });
    if (!enr || enr.status === 'DROPPED') return reply.status(403).send({ success: false, message: 'Not enrolled in this course' });
    const groupId = await studentGroupId(prisma, request.user.id, courseId);
    if (!groupId) return reply.send({ success: true, data: [] });
    try {
      const r = await labCall<{ teams: Array<{ id: string; name: string; release: string; members: number }> }>('/teams/mine', { groupId, lmsUserId: request.user.id });
      return reply.send({ success: true, data: r.teams });
    } catch (err) {
      return labFail(reply, err, request);
    }
  });

  // ---- test accounts of the stand (SRS §4: listed «на странице Стенд») -----------------------------
  server.get('/test-accounts', { preHandler: [studentOrTeacherAuth] }, async (request, reply) => {
    try {
      return reply.send({ success: true, data: await testAccounts() });
    } catch (err) {
      return labFail(reply, err, request);
    }
  });

  // ---- bug reports: student ----------------------------------------------------------------------
  server.post('/reports', {
    preHandler: [studentAuth],
    config: { rateLimit: perUserRateLimit(server, 'futuremart-report', 10) },
  }, async (request, reply) => {
    const b = (request.body || {}) as Record<string, unknown>;
    const studentId = request.user.id;
    const courseId = str(b.courseId, 64);
    const fields = {
      title: str(b.title, 300),
      steps: str(b.steps, 5000),
      expected: str(b.expected, 3000),
      actual: str(b.actual, 3000),
      environment: optStr(b.environment, 300),
      severity: optStr(b.severity, 40),
      priority: optStr(b.priority, 40),
      attachments: optStr(b.attachments, 1000),
    };
    if (!courseId || !fields.title || !fields.steps || !fields.expected || !fields.actual) {
      return reply.status(400).send({ success: false, code: 'VALIDATION', message: 'title, steps, expected and actual are required' });
    }
    if (fields.attachments && !/^https?:\/\//i.test(fields.attachments)) {
      return reply.status(400).send({ success: false, code: 'VALIDATION', message: 'attachments must be an http(s) link' });
    }
    if (!(await isFutureMartCourse(prisma, courseId))) return reply.status(404).send({ success: false, message: 'FutureMart is not enabled for this course' });
    const enr = await prisma.studentCourse.findUnique({ where: { studentId_courseId: { studentId, courseId } }, select: { status: true } });
    if (!enr || enr.status === 'DROPPED') return reply.status(403).send({ success: false, message: 'Not enrolled in this course' });
    let lessonId: string | null = null;
    if (b.lessonId) {
      const lid = str(b.lessonId, 64);
      if (!(await isLessonOpenForStudent(prisma, studentId, courseId, lid))) return reply.status(400).send({ success: false, message: 'Lesson not available' });
      lessonId = lid;
    }

    // Bugs already credited to this student (effective verdict found) → the matcher answers "duplicate"
    const previous = await prisma.bugReport.findMany({
      where: { studentId, courseId },
      select: { verdict: true, teacherVerdict: true, bugId: true, teacherBugId: true },
    });
    const alreadyFoundIds = [...new Set(previous.filter((r) => effectiveVerdict(r) === 'found').map(effectiveBugId).filter((x): x is string => !!x))];

    let result: {
      verdict: string; bugId: string | null; score: number; reasons: string[]; candidates: unknown;
      quality: { score: number; summary: string; criteria: unknown }; release: string; tenantId: string | null;
    } | null = null;
    try {
      result = await labCall('/reports/match', {
        lmsUserId: studentId,
        courseId,
        groupId: await studentGroupId(prisma, studentId, courseId),
        report: {
          title: fields.title, steps: fields.steps, expected: fields.expected, actual: fields.actual,
          environment: fields.environment, severity: fields.severity, priority: fields.priority,
          attachments: fields.attachments ? [fields.attachments] : null,
        },
        alreadyFoundIds,
      });
    } catch (err) {
      if (!(err instanceof LabError)) throw err;
      request.log.warn({ code: err.code }, 'futuremart report match failed — stored for the teacher');
    }

    const verdict = result && (VERDICTS as readonly string[]).includes(result.verdict) ? result.verdict : 'unknown';
    const report = await prisma.bugReport.create({
      data: {
        studentId, courseId, lessonId, ...fields,
        tenant: result?.tenantId ?? null,
        release: result?.release ?? null,
        verdict,
        bugId: result?.bugId ?? null,
        score: result?.score ?? null,
        reasons: result ? (result.reasons as any) : ['Стенд недоступен — проверит учитель'],
        candidates: (result?.candidates as any) ?? undefined,
        qualityScore: result ? Math.round(result.quality.score) : null,
        qualityFeedback: result ? ({ summary: result.quality.summary, criteria: result.quality.criteria } as any) : undefined,
      },
    });
    return reply.status(201).send({ success: true, data: forStudent(report) });
  });

  /** Student view of a report: verdict + quality feedback, never the matched bug id or match reasons. */
  function forStudent(r: {
    id: string; title: string; lessonId: string | null; verdict: string; teacherVerdict: string | null; qualityScore: number | null;
    qualityFeedback: unknown; createdAt: Date; severity: string | null; priority: string | null;
  }) {
    return {
      id: r.id, title: r.title, lessonId: r.lessonId, severity: r.severity, priority: r.priority,
      verdict: effectiveVerdict(r), reviewedByTeacher: !!r.teacherVerdict,
      qualityScore: r.qualityScore, qualityFeedback: r.qualityFeedback, createdAt: r.createdAt,
    };
  }

  server.get('/reports/my', { preHandler: [studentAuth] }, async (request, reply) => {
    const q = request.query as { courseId?: string; lessonId?: string };
    if (!q.courseId) return reply.status(400).send({ success: false, message: 'courseId is required' });
    const rows = await prisma.bugReport.findMany({
      where: { studentId: request.user.id, courseId: q.courseId, ...(q.lessonId ? { lessonId: q.lessonId } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return reply.send({ success: true, data: rows.map(forStudent) });
  });

  // ---- bug reports: teacher ----------------------------------------------------------------------
  // Is FutureMart on for this course (teacher course page shows «Баг-репорты» only then)
  server.get('/courses/:courseId/status', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    if (!(await isCourseStaff(server, request.user, courseId))) return reply.status(403).send({ success: false, message: 'Access denied' });
    return reply.send({ success: true, data: { enabled: await isFutureMartCourse(prisma, courseId), configured: futuremartConfig().enabled } });
  });

  server.get('/courses/:courseId/reports', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    const q = request.query as { verdict?: string; groupId?: string; format?: string };
    if (!(await isCourseStaff(server, request.user, courseId))) return reply.status(403).send({ success: false, message: 'Access denied' });

    let studentFilter: { studentId?: { in: string[] } } = {};
    if (q.groupId) {
      const members = await prisma.studentCourse.findMany({ where: { courseId, groupId: q.groupId }, select: { studentId: true } });
      studentFilter = { studentId: { in: members.map((m) => m.studentId) } };
    }
    const rows = await prisma.bugReport.findMany({
      where: { courseId, ...studentFilter },
      orderBy: { createdAt: 'desc' },
      take: 2000,
      include: { student: { select: { id: true, name: true, email: true } }, lesson: { select: { id: true, titleRu: true, teacherGuide: true } } },
    });
    const enrollments = await prisma.studentCourse.findMany({ where: { courseId, studentId: { in: [...new Set(rows.map((r) => r.studentId))] } }, select: { studentId: true, group: { select: { id: true, name: true } } } });
    const groupOf = new Map(enrollments.map((e) => [e.studentId, e.group]));
    const items = rows
      .map((r) => ({
        id: r.id,
        student: r.student,
        group: groupOf.get(r.studentId) ?? null,
        lesson: r.lesson ? { id: r.lesson.id, title: r.lesson.titleRu, code: lessonCode(r.lesson.teacherGuide) } : null,
        title: r.title, steps: r.steps, expected: r.expected, actual: r.actual, environment: r.environment,
        severity: r.severity, priority: r.priority, attachments: r.attachments, release: r.release,
        autoVerdict: r.verdict, bugId: r.bugId, score: r.score, reasons: r.reasons, candidates: r.candidates,
        qualityScore: r.qualityScore, qualityFeedback: r.qualityFeedback,
        teacherVerdict: r.teacherVerdict, teacherBugId: r.teacherBugId, teacherNote: r.teacherNote, reviewedAt: r.reviewedAt,
        verdict: effectiveVerdict(r), effectiveBugId: effectiveBugId(r), createdAt: r.createdAt,
      }))
      .filter((r) => !q.verdict || r.verdict === q.verdict);

    // Per-student counters over all of the (group-filtered) reports
    const counters = new Map<string, { studentId: string; name: string; group: string | null; total: number; found: number; duplicate: number; notABug: number; unknown: number; avgQuality: number | null; q: number[] }>();
    for (const r of rows) {
      const c = counters.get(r.studentId) ?? { studentId: r.studentId, name: r.student.name, group: groupOf.get(r.studentId)?.name ?? null, total: 0, found: 0, duplicate: 0, notABug: 0, unknown: 0, avgQuality: null, q: [] };
      c.total++;
      const v = effectiveVerdict(r);
      if (v === 'found') c.found++;
      else if (v === 'duplicate') c.duplicate++;
      else if (v === 'not_a_bug') c.notABug++;
      else c.unknown++;
      if (r.qualityScore !== null) c.q.push(r.qualityScore);
      counters.set(r.studentId, c);
    }
    const students = [...counters.values()]
      .map(({ q: qs, ...c }) => ({ ...c, avgQuality: qs.length ? Math.round(qs.reduce((a, x) => a + x, 0) / qs.length) : null }))
      .sort((a, b) => b.found - a.found || a.name.localeCompare(b.name));

    if (q.format === 'csv') {
      const header = ['createdAt', 'student', 'email', 'group', 'lesson', 'title', 'verdict', 'autoVerdict', 'bugId', 'score', 'quality', 'severity', 'priority', 'environment', 'release', 'teacherNote'];
      const lines = [header.join(',')].concat(items.map((r) => [
        r.createdAt.toISOString(), r.student.name, r.student.email, r.group?.name ?? '', r.lesson?.code ?? '', r.title, r.verdict, r.autoVerdict,
        r.effectiveBugId ?? '', r.score === null ? '' : r.score.toFixed(2), r.qualityScore ?? '', r.severity ?? '', r.priority ?? '', r.environment ?? '', r.release ?? '', r.teacherNote ?? '',
      ].map(csvCell).join(',')));
      return reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', `attachment; filename="bug-reports-${courseId}.csv"`)
        .send(`﻿${lines.join('\r\n')}\r\n`);
    }
    const groups = await prisma.group.findMany({ where: { courseId, isDefault: false }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true } });
    return reply.send({ success: true, data: { items, students, groups } });
  });

  server.patch('/reports/:reportId', { preHandler: [adminOrTeacherAuth] }, async (request, reply) => {
    const { reportId } = request.params as { reportId: string };
    const b = (request.body || {}) as { teacherVerdict?: string | null; teacherBugId?: string | null; teacherNote?: string | null };
    const report = await prisma.bugReport.findUnique({ where: { id: reportId }, select: { id: true, courseId: true } });
    if (!report) return reply.status(404).send({ success: false, message: 'Report not found' });
    if (!(await isCourseStaff(server, request.user, report.courseId))) return reply.status(403).send({ success: false, message: 'Access denied' });
    if (b.teacherVerdict !== undefined && b.teacherVerdict !== null && !(VERDICTS as readonly string[]).includes(b.teacherVerdict)) {
      return reply.status(400).send({ success: false, message: `teacherVerdict must be one of ${VERDICTS.join(', ')} or null` });
    }
    if (b.teacherBugId && !/^BUG-[A-Z]+-\d{2,3}$/.test(b.teacherBugId)) return reply.status(400).send({ success: false, message: 'teacherBugId must look like BUG-CAT-07' });
    const updated = await prisma.bugReport.update({
      where: { id: reportId },
      data: {
        ...(b.teacherVerdict !== undefined ? { teacherVerdict: b.teacherVerdict } : {}),
        ...(b.teacherBugId !== undefined ? { teacherBugId: b.teacherBugId || null } : {}),
        ...(b.teacherNote !== undefined ? { teacherNote: optStr(b.teacherNote, 2000) } : {}),
        reviewedById: request.user.id,
        reviewedAt: new Date(),
      },
    });
    return reply.send({ success: true, data: { id: updated.id, verdict: effectiveVerdict(updated), teacherVerdict: updated.teacherVerdict, teacherBugId: updated.teacherBugId, teacherNote: updated.teacherNote } });
  });
}
