import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { LEVELS } from './futuremart.js';

/**
 * Import of the FutureMart lesson blocks into the LMS (idempotent):
 *  - `<code>.futuremart_tasks.json` → LessonTaskTemplate rows of the lesson whose teacherGuide carries
 *    `<!-- qa-import:<code> -->` (key: lessonId + source "futuremart:<code>#<index>"); templates that
 *    disappeared from the file are deleted (an assignment already issued from one stays, unlinked);
 *  - `<code>.md` → a separate block of Lesson.teacherGuide between `<!-- futuremart:start -->` and
 *    `<!-- futuremart:end -->`, replaced on re-import; the rest of the guide is never touched.
 * Host names of the docs (stage.lab.futureup.az / lab.futureup.az) can be rewritten to the live stand.
 */

export const FM_START = '<!-- futuremart:start -->';
export const FM_END = '<!-- futuremart:end -->';
const BLOCK_RE = /<!-- futuremart:start -->[\s\S]*?<!-- futuremart:end -->/;
const SOURCE_PREFIX = 'futuremart:';

export interface TaskFileEntry {
  level: string;
  title: string;
  description: string;
  estimatedMinutes?: number | null;
  check?: string | null;
}

export interface ImportOptions {
  dir: string;
  courseSlug: string;
  dryRun?: boolean;
  /** [from, to] host replacements applied to texts (longest first). */
  hostMap?: Array<[string, string]>;
  log?: (msg: string) => void;
}

export interface ImportStats {
  lessons: number;
  created: number;
  updated: number;
  unchanged: number;
  deleted: number;
  guidesUpdated: number;
  missingLessons: string[];
}

/** Replaces (or appends) the FutureMart block of a teacher guide. Returns the new guide. */
export function upsertGuideBlock(guide: string | null, md: string): string {
  const block = `${FM_START}\n${md.trim()}\n${FM_END}`;
  const base = guide ?? '';
  if (BLOCK_RE.test(base)) return base.replace(BLOCK_RE, () => block);
  return base.trim() ? `${base.replace(/\s+$/, '')}\n\n${block}\n` : `${block}\n`;
}

function applyHosts(text: string, hostMap: Array<[string, string]>) {
  let out = text;
  // Placeholders first, so "lab.futureup.az" does not rewrite the inside of "stage.lab.futureup.az".
  const sorted = [...hostMap].sort((a, b) => b[0].length - a[0].length);
  sorted.forEach(([from], i) => (out = out.split(from).join(`\u0000${i}\u0000`)));
  sorted.forEach(([, to], i) => (out = out.split(`\u0000${i}\u0000`).join(to)));
  return out;
}

function validate(code: string, raw: unknown): TaskFileEntry[] {
  if (!Array.isArray(raw)) throw new Error(`${code}.futuremart_tasks.json: expected an array`);
  return raw.map((t, i) => {
    const e = t as Partial<TaskFileEntry>;
    if (!e || typeof e.title !== 'string' || !e.title.trim()) throw new Error(`${code}#${i}: title is required`);
    if (typeof e.description !== 'string') throw new Error(`${code}#${i}: description is required`);
    if (!LEVELS.includes(e.level as (typeof LEVELS)[number])) throw new Error(`${code}#${i}: level must be one of ${LEVELS.join('|')}`);
    return {
      level: e.level as string,
      title: e.title.trim(),
      description: e.description,
      estimatedMinutes: typeof e.estimatedMinutes === 'number' ? Math.round(e.estimatedMinutes) : null,
      check: typeof e.check === 'string' ? e.check : null,
    };
  });
}

/** Lesson codes present in the directory (files `<code>.futuremart_tasks.json`), in natural order. */
export function lessonCodesIn(dir: string): string[] {
  return readdirSync(dir)
    .map((f) => /^(.+)\.futuremart_tasks\.json$/.exec(f)?.[1])
    .filter((c): c is string => !!c)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

export async function importFutureMartTasks(prisma: PrismaClient, opts: ImportOptions): Promise<ImportStats> {
  const log = opts.log ?? (() => undefined);
  const hostMap = opts.hostMap ?? [];
  const stats: ImportStats = { lessons: 0, created: 0, updated: 0, unchanged: 0, deleted: 0, guidesUpdated: 0, missingLessons: [] };
  const course = await prisma.course.findUnique({ where: { slug: opts.courseSlug }, select: { id: true } });
  if (!course) throw new Error(`Course "${opts.courseSlug}" not found`);
  const lessons = await prisma.lesson.findMany({ where: { courseId: course.id }, select: { id: true, teacherGuide: true } });

  for (const code of lessonCodesIn(opts.dir)) {
    const marker = `<!-- qa-import:${code} -->`;
    const lesson = lessons.find((l) => l.teacherGuide?.includes(marker));
    if (!lesson) {
      stats.missingLessons.push(code);
      log(`! ${code}: no lesson with ${marker} in course ${opts.courseSlug}`);
      continue;
    }
    stats.lessons++;
    const tasks = validate(code, JSON.parse(readFileSync(join(opts.dir, `${code}.futuremart_tasks.json`), 'utf8')));
    const existing = await prisma.lessonTaskTemplate.findMany({ where: { lessonId: lesson.id, source: { startsWith: SOURCE_PREFIX } } });
    const bySource = new Map(existing.map((t) => [t.source, t]));
    const keep = new Set<string>();

    for (const [i, t] of tasks.entries()) {
      const source = `${SOURCE_PREFIX}${code}#${i}`;
      keep.add(source);
      const data = {
        level: t.level,
        title: applyHosts(t.title, hostMap),
        description: applyHosts(t.description, hostMap),
        estimatedMinutes: t.estimatedMinutes ?? null,
        check: t.check ?? null,
        position: i,
      };
      const cur = bySource.get(source);
      if (!cur) {
        stats.created++;
        if (!opts.dryRun) await prisma.lessonTaskTemplate.create({ data: { lessonId: lesson.id, source, ...data } });
      } else if (
        cur.level !== data.level || cur.title !== data.title || cur.description !== data.description ||
        cur.estimatedMinutes !== data.estimatedMinutes || cur.check !== data.check || cur.position !== data.position
      ) {
        stats.updated++;
        if (!opts.dryRun) await prisma.lessonTaskTemplate.update({ where: { id: cur.id }, data });
      } else {
        stats.unchanged++;
      }
    }
    const stale = existing.filter((t) => !keep.has(t.source));
    if (stale.length) {
      stats.deleted += stale.length;
      if (!opts.dryRun) await prisma.lessonTaskTemplate.deleteMany({ where: { id: { in: stale.map((t) => t.id) } } });
    }

    const mdPath = join(opts.dir, `${code}.md`);
    if (existsSync(mdPath)) {
      const guide = upsertGuideBlock(lesson.teacherGuide, applyHosts(readFileSync(mdPath, 'utf8'), hostMap));
      if (guide !== lesson.teacherGuide) {
        stats.guidesUpdated++;
        if (!opts.dryRun) await prisma.lesson.update({ where: { id: lesson.id }, data: { teacherGuide: guide } });
      }
    }
    log(`  ${code}: ${tasks.length} task(s)`);
  }
  return stats;
}
