import { FastifyInstance } from 'fastify';
import { studentAuth } from '../middleware/auth.middleware.js';
import { habitView, parseHabitPatch, updateHabit, ensureHabit, localDate } from '../utils/habit.js';

/**
 * Daily goal + streak of the student (registered under /api/student).
 *   GET /habit → HabitView (utils/habit.ts)
 *   PUT /habit { dailyGoal?, timezone?, remindersEnabled?, preferredHour?, vacationUntil? } → HabitView
 */
export async function studentHabitRoutes(server: FastifyInstance) {
  server.get('/habit', { preHandler: [studentAuth] }, async (request, reply) => {
    return reply.send({ success: true, data: await habitView(server.prisma, request.user.id) });
  });

  server.put('/habit', { preHandler: [studentAuth] }, async (request, reply) => {
    const habit = await ensureHabit(server.prisma, request.user.id);
    const parsed = parseHabitPatch(request.body, localDate(new Date(), habit.timezone));
    if ('error' in parsed) {
      return reply.status(400).send({ success: false, code: parsed.error, message: 'Invalid habit settings' });
    }
    return reply.send({ success: true, data: await updateHabit(server.prisma, request.user.id, parsed.patch) });
  });
}
