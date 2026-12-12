import type { FastifyInstance } from 'fastify';
import { runAssignmentDueJob } from './utils/course-events.js';
import { runStreakReminderJob } from './utils/habit.js';
import { runAiGradingJob } from './services/ai-grading.js';

/**
 * In-process interval jobs, started by server.ts after listen (never in tests: JOBS_ENABLED=false).
 * Every job is idempotent in the database (claims), so restarts and several API processes do not send
 * duplicates. A run never overlaps the previous one of the same job.
 */

export interface Job {
  name: string;
  everyMs: number;
  run: (app: FastifyInstance) => Promise<unknown>;
}

export const JOBS: Job[] = [
  { name: 'assignment-due', everyMs: 60 * 60_000, run: (app) => runAssignmentDueJob(app.prisma) },
  { name: 'streak-reminders', everyMs: 15 * 60_000, run: (app) => runStreakReminderJob(app.prisma) },
  // AI grading of self-paced students' submissions that were not graded right after submit (restart, daily cap)
  { name: 'ai-grading', everyMs: 5 * 60_000, run: (app) => runAiGradingJob(app.prisma) },
];

export function startJobs(app: FastifyInstance, jobs: Job[] = JOBS): () => void {
  if (process.env.JOBS_ENABLED === 'false') return () => {};
  const timers: NodeJS.Timeout[] = [];
  for (const job of jobs) {
    let running = false;
    const tick = async () => {
      if (running) return;
      running = true;
      try {
        const result = await job.run(app);
        app.log.debug({ job: job.name, result }, 'job done');
      } catch (err) {
        app.log.error({ err, job: job.name }, 'job failed');
      } finally {
        running = false;
      }
    };
    const first = setTimeout(tick, 30_000); // let the server settle after a (re)start
    const every = setInterval(tick, job.everyMs);
    first.unref();
    every.unref();
    timers.push(first, every);
  }
  app.log.info({ jobs: jobs.map((j) => j.name) }, 'background jobs started');
  return () => timers.forEach((t) => clearTimeout(t));
}
