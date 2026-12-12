import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { Prisma } from '@prisma/client';
import { adminAuth, adminWriteAuth } from '../middleware/auth.middleware.js';
import { auditLog } from '../utils/audit.js';
import { logServerEvent } from '../utils/events.js';
import { courseProgressMap, REAL_STUDENT } from '../utils/lesson-access.js';

/**
 * Admin: study groups of a course and their members. Registered under /api/admin/groups.
 *
 * Membership is per enrollment (StudentCourse.groupId): a student of several courses has a group in each.
 * groupId = null means the student is NOT in a group: they see no lessons until an admin assigns a group.
 * There is no "default" group any more: legacy rows with Group.isDefault = true are never listed, never
 * addressable and never created. Deleting a group leaves its students without a group (groupId = null)
 * and removes its lesson access (GroupLesson / GroupQuizAccess cascade).
 * In member-moving endpoints the target "none" (or null / "") means "remove from the group".
 *
 * Reading: any admin (adminAuth). Changes: ADMIN / SUPER_ADMIN only (adminWriteAuth; EDITOR is read-only).
 * Teachers have read-only views in /api/teacher/courses/:courseId/lesson-groups.
 */

const MAX_IDS = 500;
const idList = (v: unknown): string[] | null =>
  Array.isArray(v) && v.length > 0 && v.length <= MAX_IDS && v.every((x) => typeof x === 'string' && x.length > 0 && x.length < 64)
    ? [...new Set(v as string[])]
    : null;

const NAME_MAX = 120;

/** Parses an optional date field: undefined = not provided, null = clear, Date = set, 'invalid' = bad input. */
function parseDate(v: unknown): Date | null | undefined | 'invalid' {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  if (typeof v !== 'string') return 'invalid';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? 'invalid' : d;
}

const groupSelect = { id: true, name: true, courseId: true, isDefault: true, selfPaced: true, startDate: true, endDate: true, createdAt: true } as const;

export async function adminGroupRoutes(server: FastifyInstance) {
  const prisma = server.prisma;

  function journal(request: FastifyRequest, action: string, courseId: string, meta: Record<string, unknown>) {
    const u = request.user;
    auditLog(prisma, request, {
      event: `GROUP_${action.toUpperCase()}`,
      userId: u.id,
      userType: u.type,
      metadata: { courseId, ...meta },
    });
    logServerEvent(prisma, request, { type: 'group_admin', courseId, meta: { action, ...meta } });
  }

  async function courseOr404(courseId: string, reply: FastifyReply) {
    const course = await prisma.course.findUnique({
      where: { id: courseId },
      select: { id: true, titleAz: true, titleRu: true, titleEn: true, slug: true },
    });
    if (!course) reply.status(404).send({ success: false, message: 'Course not found' });
    return course;
  }

  /** Resolves a real group id (legacy default groups are treated as not found). */
  async function groupOr404(groupId: string, reply: FastifyReply, courseId?: string) {
    const g = await prisma.group.findUnique({ where: { id: groupId }, select: groupSelect });
    if (!g || g.isDefault || (courseId && g.courseId !== courseId)) {
      reply.status(404).send({ success: false, message: 'Group not found' });
      return null;
    }
    return g;
  }

  /**
   * Target of a member move: a real group of the course, or null = "without a group"
   * ("none", null or ""). Legacy "default" aliases are gone: an archived ex-default group keeps its
   * "default-<courseId>" id and is addressed like any other group.
   * undefined = the error reply was already sent.
   */
  async function targetOr404(raw: unknown, reply: FastifyReply, courseId: string): Promise<{ id: string | null } | undefined> {
    if (raw === null || raw === undefined || raw === '' || raw === 'none') {
      return (await courseOr404(courseId, reply)) ? { id: null } : undefined;
    }
    if (typeof raw !== 'string') {
      reply.status(400).send({ success: false, message: 'Invalid groupId' });
      return undefined;
    }
    const g = await groupOr404(raw, reply, courseId);
    return g ? { id: g.id } : undefined;
  }

  /** Real groups of a course with student counts + the number of enrolled students without a group. */
  async function courseGroupsWithUngrouped(courseId: string) {
    const [groups, enrolled, openCounts] = await Promise.all([
      prisma.group.findMany({ where: { courseId, isDefault: false }, orderBy: { createdAt: 'asc' }, select: groupSelect }),
      prisma.studentCourse.findMany({ where: { courseId, student: REAL_STUDENT }, select: { groupId: true, status: true } }),
      prisma.groupLesson.groupBy({ by: ['groupId'], where: { group: { courseId, isDefault: false }, openedAt: { not: null } }, _count: { _all: true } }),
    ]);
    const realIds = new Set(groups.map((g) => g.id));
    const counts = new Map<string, { all: number; active: number }>();
    const ungrouped = { studentCount: 0, activeStudentCount: 0 };
    for (const e of enrolled) {
      if (e.groupId && realIds.has(e.groupId)) {
        const c = counts.get(e.groupId) || { all: 0, active: 0 };
        c.all++;
        if (e.status === 'ACTIVE') c.active++;
        counts.set(e.groupId, c);
      } else {
        ungrouped.studentCount++;
        if (e.status === 'ACTIVE') ungrouped.activeStudentCount++;
      }
    }
    const open = new Map(openCounts.map((o) => [o.groupId, o._count._all]));
    return {
      groups: groups.map((g) => ({
        ...g,
        studentCount: counts.get(g.id)?.all || 0,
        activeStudentCount: counts.get(g.id)?.active || 0,
        openLessons: open.get(g.id) || 0,
      })),
      ungrouped,
    };
  }
  const courseGroups = async (courseId: string) => (await courseGroupsWithUngrouped(courseId)).groups;

  /**
   * Enrollments of the course (optionally only of one group, or groupId null = only students without a group),
   * with their group and progress.
   */
  async function enrollments(courseId: string, opts: { groupId?: string | null; search?: string } = {}) {
    // Test accounts (Student.isTest) are never listed / counted as group members
    const where: Prisma.StudentCourseWhereInput = { courseId, student: REAL_STUDENT };
    if (opts.groupId === null) where.OR = [{ groupId: null }, { group: { isDefault: true } }, { group: { courseId: { not: courseId } } }];
    else if (opts.groupId) where.groupId = opts.groupId;
    if (opts.search) {
      where.student = {
        ...REAL_STUDENT,
        OR: [
          { name: { contains: opts.search, mode: 'insensitive' } },
          { email: { contains: opts.search, mode: 'insensitive' } },
          { phone: { contains: opts.search, mode: 'insensitive' } },
        ],
      };
    }
    const rows = await prisma.studentCourse.findMany({
      where,
      select: {
        status: true, startDate: true, groupId: true,
        group: { select: { id: true, name: true, courseId: true, isDefault: true } },
        student: { select: { id: true, name: true, email: true, phone: true, photo: true, isActive: true } },
      },
      orderBy: { student: { name: 'asc' } },
      take: 1000,
    });
    const progress = await courseProgressMap(prisma, courseId, rows.map((r) => r.student.id));
    return rows.map((r) => {
      const inCourse = r.group && r.group.courseId === courseId && !r.group.isDefault;
      return {
        ...r.student,
        status: r.status,
        enrolledAt: r.startDate,
        groupId: inCourse ? r.group!.id : null,
        groupName: inCourse ? r.group!.name : null,
        noGroup: !inCourse,
        progress: progress.get(r.student.id) ?? null,
      };
    });
  }

  /**
   * Puts enrolled students into a group of the course (moving them from their current group).
   * target null = remove from the group. Returns per-student moves or the list of not enrolled ids.
   */
  async function assign(courseId: string, targetGroupId: string | null, studentIds: string[]) {
    const rows = await prisma.studentCourse.findMany({
      where: { courseId, studentId: { in: studentIds } },
      select: { studentId: true, groupId: true },
    });
    const enrolled = new Set(rows.map((r) => r.studentId));
    const notEnrolled = studentIds.filter((id) => !enrolled.has(id));
    if (notEnrolled.length) return { notEnrolled, moved: [] as Array<{ studentId: string; from: string | null; to: string | null }> };
    const toValue = targetGroupId;
    const moved = rows
      .filter((r) => (r.groupId ?? null) !== toValue)
      .map((r) => ({ studentId: r.studentId, from: r.groupId ?? null, to: targetGroupId }));
    if (moved.length) {
      await prisma.studentCourse.updateMany({
        where: { courseId, studentId: { in: moved.map((m) => m.studentId) } },
        data: { groupId: toValue },
      });
    }
    return { notEnrolled, moved };
  }

  // ─── Groups ────────────────────────────────────────────

  // GET /courses/:courseId — real groups of the course with counts, students without a group, course teachers
  server.get('/courses/:courseId', { preHandler: [adminAuth] }, async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    const course = await courseOr404(courseId, reply);
    if (!course) return;
    const [{ groups, ungrouped }, teachers] = await Promise.all([
      courseGroupsWithUngrouped(courseId),
      prisma.teacherCourse.findMany({
        where: { courseId },
        select: { teacher: { select: { id: true, nameAz: true, nameRu: true, nameEn: true, photo: true } } },
      }),
    ]);
    return reply.send({ success: true, data: { course, teachers: teachers.map((t) => t.teacher), groups, ungrouped } });
  });

  // POST /courses/:courseId — create a group { name, startDate?, endDate?, selfPaced? } (isDefault is never accepted)
  // selfPaced = «Самостоятельное обучение» (utils/self-paced.ts): per-student sequential lessons, AI grading,
  // no deadlines, hidden from the course teachers.
  server.post('/courses/:courseId', { preHandler: [adminWriteAuth] }, async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    if (!(await courseOr404(courseId, reply))) return;
    const body = (request.body || {}) as { name?: unknown; startDate?: unknown; endDate?: unknown; selfPaced?: unknown };
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > NAME_MAX) return reply.status(400).send({ success: false, message: `name is required (1-${NAME_MAX} chars)` });
    if (body.selfPaced !== undefined && typeof body.selfPaced !== 'boolean') return reply.status(400).send({ success: false, message: 'selfPaced must be a boolean' });
    const startDate = parseDate(body.startDate);
    const endDate = parseDate(body.endDate);
    if (startDate === 'invalid' || endDate === 'invalid') return reply.status(400).send({ success: false, message: 'Invalid date' });
    if (startDate && endDate && endDate < startDate) return reply.status(400).send({ success: false, message: 'endDate must be after startDate' });
    const dup = await prisma.group.findFirst({ where: { courseId, name: { equals: name, mode: 'insensitive' } }, select: { id: true } });
    if (dup) return reply.status(409).send({ success: false, message: 'A group with this name already exists in the course' });
    const group = await prisma.group.create({
      data: { courseId, name, startDate: startDate ?? null, endDate: endDate ?? null, isDefault: false, selfPaced: body.selfPaced === true },
      select: groupSelect,
    });
    journal(request, 'create', courseId, { groupId: group.id, name, selfPaced: group.selfPaced });
    return reply.status(201).send({ success: true, data: group });
  });

  // PUT /:groupId — update { name?, startDate?, endDate?, selfPaced? }
  server.put('/:groupId', { preHandler: [adminWriteAuth] }, async (request, reply) => {
    const { groupId } = request.params as { groupId: string };
    const g = await groupOr404(groupId, reply);
    if (!g) return;
    const body = (request.body || {}) as { name?: unknown; startDate?: unknown; endDate?: unknown; selfPaced?: unknown };
    const data: Prisma.GroupUpdateInput = {};
    if (body.selfPaced !== undefined) {
      if (typeof body.selfPaced !== 'boolean') return reply.status(400).send({ success: false, message: 'selfPaced must be a boolean' });
      if (body.selfPaced !== g.selfPaced) data.selfPaced = body.selfPaced;
    }
    if (body.name !== undefined) {
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!name || name.length > NAME_MAX) return reply.status(400).send({ success: false, message: `name must be 1-${NAME_MAX} chars` });
      const dup = await prisma.group.findFirst({
        where: { courseId: g.courseId, id: { not: g.id }, name: { equals: name, mode: 'insensitive' } },
        select: { id: true },
      });
      if (dup) return reply.status(409).send({ success: false, message: 'A group with this name already exists in the course' });
      data.name = name;
    }
    const startDate = parseDate(body.startDate);
    const endDate = parseDate(body.endDate);
    if (startDate === 'invalid' || endDate === 'invalid') return reply.status(400).send({ success: false, message: 'Invalid date' });
    if (startDate !== undefined) data.startDate = startDate;
    if (endDate !== undefined) data.endDate = endDate;
    const s = startDate !== undefined ? startDate : g.startDate;
    const e = endDate !== undefined ? endDate : g.endDate;
    if (s && e && e < s) return reply.status(400).send({ success: false, message: 'endDate must be after startDate' });
    if (!Object.keys(data).length) return reply.status(400).send({ success: false, message: 'Nothing to update' });
    const group = await prisma.group.update({ where: { id: g.id }, data, select: groupSelect });
    journal(request, 'update', g.courseId, {
      groupId: g.id,
      changes: Object.keys(data),
      ...(data.name ? { from: g.name, to: data.name } : {}),
      ...(data.selfPaced !== undefined ? { selfPaced: data.selfPaced } : {}),
    });
    return reply.send({ success: true, data: group });
  });

  // DELETE /:groupId — delete a group; its students are left without a group
  server.delete('/:groupId', { preHandler: [adminWriteAuth] }, async (request, reply) => {
    const { groupId } = request.params as { groupId: string };
    const g = await groupOr404(groupId, reply);
    if (!g) return;
    const members = await prisma.studentCourse.count({ where: { groupId: g.id } });
    await prisma.$transaction([
      prisma.studentCourse.updateMany({ where: { groupId: g.id }, data: { groupId: null } }),
      prisma.student.updateMany({ where: { groupId: g.id }, data: { groupId: null } }), // legacy column
      prisma.group.delete({ where: { id: g.id } }), // GroupLesson / GroupQuizAccess cascade
    ]);
    journal(request, 'delete', g.courseId, { groupId: g.id, name: g.name, studentsUngrouped: members });
    return reply.send({ success: true, data: { id: g.id, studentsUngrouped: members } });
  });

  // ─── Members ───────────────────────────────────────────

  // GET /courses/:courseId/enrollments?search=&groupId= — enrolled students with their group (member picker)
  // groupId=none → only students without a group
  server.get('/courses/:courseId/enrollments', { preHandler: [adminAuth] }, async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    const q = request.query as { search?: string; groupId?: string };
    if (!(await courseOr404(courseId, reply))) return;
    let groupId: string | null | undefined;
    if (q.groupId) {
      const t = await targetOr404(q.groupId, reply, courseId);
      if (!t) return;
      groupId = t.id;
    }
    const search = typeof q.search === 'string' ? q.search.trim().slice(0, 100) : '';
    return reply.send({ success: true, data: await enrollments(courseId, { groupId, search: search || undefined }) });
  });

  // GET /:groupId/students — members of a group
  server.get('/:groupId/students', { preHandler: [adminAuth] }, async (request, reply) => {
    const { groupId } = request.params as { groupId: string };
    const g = await groupOr404(groupId, reply);
    if (!g) return;
    return reply.send({ success: true, data: { group: g, students: await enrollments(g.courseId, { groupId: g.id }) } });
  });

  // POST /:groupId/students { studentIds } — add enrolled students (moves them from their current group).
  // Not enrolled -> 409 { notEnrolled } : enroll them first with POST /courses/:courseId/enroll.
  server.post('/:groupId/students', { preHandler: [adminWriteAuth] }, async (request, reply) => {
    const { groupId } = request.params as { groupId: string };
    const g = await groupOr404(groupId, reply);
    if (!g) return;
    const ids = idList((request.body as { studentIds?: unknown })?.studentIds);
    if (!ids) return reply.status(400).send({ success: false, message: 'studentIds must be a non-empty array' });
    const r = await assign(g.courseId, g.id, ids);
    if (r.notEnrolled.length) {
      return reply.status(409).send({
        success: false,
        code: 'NOT_ENROLLED',
        message: 'Some students are not enrolled in this course. Enroll them first.',
        data: { notEnrolled: r.notEnrolled, enrollUrl: `/api/admin/groups/courses/${g.courseId}/enroll` },
      });
    }
    if (r.moved.length) journal(request, 'members_add', g.courseId, { groupId: g.id, moved: r.moved });
    return reply.send({ success: true, data: { moved: r.moved, students: await enrollments(g.courseId, { groupId: g.id }) } });
  });

  // DELETE /:groupId/students/:studentId — remove from the group (the student is left without a group)
  server.delete('/:groupId/students/:studentId', { preHandler: [adminWriteAuth] }, async (request, reply) => {
    const { groupId, studentId } = request.params as { groupId: string; studentId: string };
    const g = await groupOr404(groupId, reply);
    if (!g) return;
    const sc = await prisma.studentCourse.findUnique({ where: { studentId_courseId: { studentId, courseId: g.courseId } }, select: { groupId: true } });
    if (!sc || sc.groupId !== g.id) return reply.status(404).send({ success: false, message: 'Student is not in this group' });
    await prisma.studentCourse.update({ where: { studentId_courseId: { studentId, courseId: g.courseId } }, data: { groupId: null } });
    journal(request, 'members_remove', g.courseId, { groupId: g.id, studentId });
    return reply.send({ success: true, data: { studentId, groupId: null } });
  });

  // POST /courses/:courseId/move { studentIds, toGroupId } — transfer between groups of the course
  // (toGroupId "none" = remove from their group)
  server.post('/courses/:courseId/move', { preHandler: [adminWriteAuth] }, async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    const body = (request.body || {}) as { studentIds?: unknown; toGroupId?: unknown };
    if (typeof body.toGroupId !== 'string' || !body.toGroupId) return reply.status(400).send({ success: false, message: 'toGroupId is required' });
    const g = await targetOr404(body.toGroupId, reply, courseId);
    if (!g) return;
    const ids = idList(body.studentIds);
    if (!ids) return reply.status(400).send({ success: false, message: 'studentIds must be a non-empty array' });
    const r = await assign(courseId, g.id, ids);
    if (r.notEnrolled.length) {
      return reply.status(409).send({ success: false, code: 'NOT_ENROLLED', message: 'Some students are not enrolled in this course', data: { notEnrolled: r.notEnrolled } });
    }
    if (r.moved.length) journal(request, 'members_move', courseId, { toGroupId: g.id, moved: r.moved });
    return reply.send({ success: true, data: { moved: r.moved } });
  });

  // POST /courses/:courseId/enroll { studentIds, groupId? } — enroll students in the course (ACTIVE),
  // optionally straight into a group. Already enrolled students are left as they are (except the group).
  server.post('/courses/:courseId/enroll', { preHandler: [adminWriteAuth] }, async (request, reply) => {
    const { courseId } = request.params as { courseId: string };
    if (!(await courseOr404(courseId, reply))) return;
    const body = (request.body || {}) as { studentIds?: unknown; groupId?: unknown };
    const ids = idList(body.studentIds);
    if (!ids) return reply.status(400).send({ success: false, message: 'studentIds must be a non-empty array' });
    let group: { id: string } | null = null;
    if (body.groupId !== undefined && body.groupId !== null && body.groupId !== '') {
      if (typeof body.groupId !== 'string') return reply.status(400).send({ success: false, message: 'Invalid groupId' });
      group = await groupOr404(body.groupId, reply, courseId);
      if (!group) return;
    }
    const students = await prisma.student.findMany({ where: { id: { in: ids } }, select: { id: true } });
    const known = new Set(students.map((s) => s.id));
    const unknown = ids.filter((id) => !known.has(id));
    if (unknown.length) return reply.status(404).send({ success: false, message: 'Some students do not exist', data: { unknown } });
    const existing = new Set((await prisma.studentCourse.findMany({
      where: { courseId, studentId: { in: ids } }, select: { studentId: true },
    })).map((e) => e.studentId));
    const created = ids.filter((id) => !existing.has(id));
    if (created.length) {
      await prisma.studentCourse.createMany({
        data: created.map((studentId) => ({ studentId, courseId, status: 'ACTIVE' as const, startDate: new Date() })),
        skipDuplicates: true,
      });
    }
    const moved = group ? (await assign(courseId, group.id, ids)).moved : [];
    journal(request, 'enroll', courseId, { enrolled: created, alreadyEnrolled: ids.filter((id) => existing.has(id)), groupId: group?.id ?? null });
    return reply.send({ success: true, data: { enrolled: created, alreadyEnrolled: ids.filter((id) => existing.has(id)), moved } });
  });

  // ─── Student page ──────────────────────────────────────

  // GET /students/:studentId — the student's courses, the group in each and the groups available there
  server.get('/students/:studentId', { preHandler: [adminAuth] }, async (request, reply) => {
    const { studentId } = request.params as { studentId: string };
    const st = await prisma.student.findUnique({ where: { id: studentId }, select: { id: true } });
    if (!st) return reply.status(404).send({ success: false, message: 'Student not found' });
    const rows = await prisma.studentCourse.findMany({
      where: { studentId },
      select: {
        courseId: true, status: true, groupId: true,
        group: { select: { courseId: true, isDefault: true } },
        course: { select: { id: true, titleAz: true, titleRu: true, titleEn: true, slug: true } },
      },
    });
    const data = [];
    for (const r of rows) {
      const groups = await courseGroups(r.courseId);
      const inCourse = r.groupId && r.group?.courseId === r.courseId && !r.group.isDefault;
      data.push({
        course: r.course,
        status: r.status,
        groupId: inCourse ? r.groupId : null, // null = without a group
        groups: groups.map((g) => ({ id: g.id, name: g.name, isDefault: g.isDefault, studentCount: g.studentCount, startDate: g.startDate })),
      });
    }
    return reply.send({ success: true, data });
  });

  // PUT /courses/:courseId/students/:studentId { groupId } — set the student's group in this course
  server.put('/courses/:courseId/students/:studentId', { preHandler: [adminWriteAuth] }, async (request, reply) => {
    const { courseId, studentId } = request.params as { courseId: string; studentId: string };
    const raw = (request.body as { groupId?: unknown })?.groupId; // null / "" / "none" = without a group
    const g = await targetOr404(raw, reply, courseId);
    if (!g) return;
    const r = await assign(courseId, g.id, [studentId]);
    if (r.notEnrolled.length) {
      return reply.status(409).send({ success: false, code: 'NOT_ENROLLED', message: 'Student is not enrolled in this course', data: { notEnrolled: r.notEnrolled } });
    }
    if (r.moved.length) journal(request, 'members_move', courseId, { toGroupId: g.id, moved: r.moved });
    return reply.send({ success: true, data: { studentId, courseId, groupId: g.id, moved: r.moved.length > 0 } });
  });
}
