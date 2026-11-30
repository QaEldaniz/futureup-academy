#!/usr/bin/env -S npx tsx
/**
 * FutureMart task bank + teacher-guide blocks → LMS (idempotent, safe to re-run).
 *
 *   cd apps/api
 *   npx tsx scripts/import-futuremart-tasks.ts [--dir ../../docs/qa-lab/teacher/lesson-blocks] [--course qa-engineering] [--dry-run]
 *
 * For every `<code>.futuremart_tasks.json` in --dir: finds the lesson of the course whose teacherGuide has
 * `<!-- qa-import:<code> -->`, upserts its LessonTaskTemplate rows and replaces the
 * `<!-- futuremart:start -->…<!-- futuremart:end -->` block of the guide with `<code>.md` (rest untouched).
 * Docs host names are rewritten to the live stand: FUTUREMART_STAGE_URL / FUTUREMART_PROD_URL
 * (defaults https://lab-stage.salesbot.az, https://lab.salesbot.az).
 * DATABASE_URL comes from the environment or apps/api/.env.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { importFutureMartTasks } from '../src/utils/futuremart-import.js';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const arg = (name: string, def: string) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const DRY = args.includes('--dry-run');
const dir = resolve(arg('--dir', resolve(here, '../../../docs/qa-lab/teacher/lesson-blocks')));
const courseSlug = arg('--course', 'qa-engineering');

if (!process.env.DATABASE_URL) {
  const envFile = resolve(here, '..', '.env');
  if (existsSync(envFile)) {
    for (const line of readFileSync(envFile, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
}
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set');
  process.exit(2);
}

const host = (url: string | undefined, def: string) => {
  try {
    return new URL(url || def).host;
  } catch {
    return new URL(def).host;
  }
};
const hostMap: Array<[string, string]> = [
  ['stage.lab.futureup.az', host(process.env.FUTUREMART_STAGE_URL, 'https://lab-stage.salesbot.az')],
  ['lab.futureup.az', host(process.env.FUTUREMART_PROD_URL, 'https://lab.salesbot.az')],
];

const dbHost = (() => {
  try {
    return new URL(process.env.DATABASE_URL!).host;
  } catch {
    return '?';
  }
})();

const prisma = new PrismaClient();
console.log(`FutureMart import${DRY ? ' (dry run)' : ''}: ${dir} → course ${courseSlug} @ ${dbHost}`);
importFutureMartTasks(prisma, { dir, courseSlug, dryRun: DRY, hostMap, log: (m) => console.log(m) })
  .then((s) => {
    console.log(
      `lessons ${s.lessons}, templates +${s.created} ~${s.updated} =${s.unchanged} -${s.deleted}, guides updated ${s.guidesUpdated}` +
        (s.missingLessons.length ? `, lessons not found: ${s.missingLessons.join(', ')}` : ''),
    );
  })
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
