#!/usr/bin/env node
/**
 * Import of the full «QA Инженерия» course into the LMS from a bundle built by
 * FutureUp-QA-Presentations/tools/build_lms_bundle.py (_work/lms_bundle.json).
 *
 *   cd apps/api
 *   node scripts/import-qa-course.mjs <bundle.json> [--dry-run] [--prune]
 *
 * Plain ESM + @prisma/client only (no tsx/TypeScript), so it runs on prod next to dist/.
 * DATABASE_URL comes from the environment or apps/api/.env.
 *
 * Idempotent:
 *  - lessons are keyed by a hidden marker in Lesson.teacherGuide (`<!-- qa-import:1.5 -->`, teacher-only);
 *    on the first run an unmarked lesson with the same titleRu is adopted (keeps its progress);
 *  - quizzes: LESSON by (lessonId, title), PRACTICE by (category, title), EXAM by title;
 *    questions are rewritten only when they changed AND the quiz has no attempts;
 *  - assignments by (lessonId, title); lesson materials by (lessonId, url);
 *    AI-tutor materials by (lessonId, title); AiTutorConfig upserted.
 * --dry-run runs every step inside a transaction and rolls it back (exact counters, no changes).
 * --prune deletes course lessons that are not in the bundle when nothing depends on them.
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';

const here = dirname(fileURLToPath(import.meta.url));

// ---------- args / env ----------
const args = process.argv.slice(2);
const DRY = args.includes('--dry-run');
const PRUNE = args.includes('--prune');
const bundlePath = args.find((a) => !a.startsWith('--'));
if (!bundlePath) {
  console.error('Usage: node scripts/import-qa-course.mjs <bundle.json> [--dry-run] [--prune]');
  process.exit(2);
}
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
const dbHost = (() => {
  try { return new URL(process.env.DATABASE_URL).host; } catch { return '?'; }
})();

const bundle = JSON.parse(readFileSync(resolve(bundlePath), 'utf8'));
const prisma = new PrismaClient();

// ---------- helpers ----------
const MARK = (num) => `<!-- qa-import:${num} -->`;
const MARK_RE = /<!-- qa-import:([^ ]+) -->/;
const TX = { timeout: 120_000, maxWait: 20_000 };
class Rollback extends Error {}

const stats = {};
const bump = (k, n = 1) => { stats[k] = (stats[k] || 0) + n; };
const warnings = [];
const warn = (msg) => { warnings.push(msg); console.log(`  ! ${msg}`); };

/** Run fn in a transaction; in dry-run mode roll it back after it finished. */
async function step(fn) {
  try {
    await prisma.$transaction(async (tx) => {
      await fn(tx);
      if (DRY) throw new Rollback();
    }, TX);
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
}

/** Bundle question -> QuizQuestion fields (same option/answer format as the LMS editors). */
function toDbQuestion(q, order) {
  let options;
  let correctAnswer;
  if (q.type === 'TRUE_FALSE') {
    // TF options are always ["Верно", "Неверно"]; LMS ids are 'true' / 'false'
    options = [{ id: 'true', text: q.options[0] ?? 'Верно' }, { id: 'false', text: q.options[1] ?? 'Неверно' }];
    correctAnswer = q.correct.map((i) => (i === 0 ? 'true' : 'false'));
  } else {
    options = q.options.map((text, i) => ({ id: String.fromCharCode(97 + i), text }));
    correctAnswer = q.correct.map((i) => String.fromCharCode(97 + i)).sort();
  }
  return {
    type: q.type, question: q.question, options, correctAnswer, points: 1, explanation: q.explanation || null, order,
    // module trainer questions remember the lesson they come from (set by the practice step)
    ...(q.sourceLessonId !== undefined ? { sourceLessonId: q.sourceLessonId } : {}),
  };
}

const textKey = (q) => `${q.type}\u0000${q.question}`;

/** Sets QuizQuestion.sourceLessonId in place (matched by type + text); safe even when the quiz has attempts. */
async function syncSourceLessons(tx, quizId, dbQs) {
  if (!dbQs.some((q) => q.sourceLessonId !== undefined)) return;
  const want = new Map(dbQs.map((q) => [textKey(q), q.sourceLessonId ?? null]));
  const current = await tx.quizQuestion.findMany({ where: { quizId }, select: { id: true, type: true, question: true, sourceLessonId: true } });
  for (const c of current) {
    const w = want.get(textKey(c));
    if (w === undefined || w === c.sourceLessonId) continue;
    await tx.quizQuestion.update({ where: { id: c.id }, data: { sourceLessonId: w } });
    bump('questions.sourceLessonSet');
  }
}

const qSig = (q) => JSON.stringify([q.type, q.question, q.options, [...q.correctAnswer].sort(), q.explanation || null, q.order, q.points]);

/** Create or update a quiz and sync its questions. */
async function upsertQuiz(tx, courseId, where, data, questions, label) {
  const existing = await tx.quiz.findFirst({ where: { courseId, ...where }, orderBy: { createdAt: 'asc' } });
  const dbQs = questions.map((q, i) => toDbQuestion(q, i));
  let quiz;
  if (!existing) {
    quiz = await tx.quiz.create({ data: { courseId, ...data, questions: { create: dbQs } } });
    bump('quizzes.created');
    bump('questions.created', dbQs.length);
    return quiz;
  }
  quiz = await tx.quiz.update({ where: { id: existing.id }, data });
  bump('quizzes.updated');
  const current = await tx.quizQuestion.findMany({ where: { quizId: quiz.id }, orderBy: { order: 'asc' } });
  const same = current.length === dbQs.length && current.every((c, i) => qSig(c) === qSig(dbQs[i]));
  if (same) { bump('questions.unchanged', dbQs.length); await syncSourceLessons(tx, quiz.id, dbQs); return quiz; }
  const attempts = await tx.quizAttempt.count({ where: { quizId: quiz.id } });
  if (attempts > 0) {
    warn(`${label}: вопросы изменились, но есть ${attempts} попыток — вопросы НЕ пересозданы`);
    bump('quizzes.questionsSkipped');
    await syncSourceLessons(tx, quiz.id, dbQs);
    return quiz;
  }
  await tx.quizQuestion.deleteMany({ where: { quizId: quiz.id } });
  await tx.quizQuestion.createMany({ data: dbQs.map((q) => ({ ...q, quizId: quiz.id })) });
  bump('questions.recreated', dbQs.length);
  return quiz;
}

const DELIVERABLE = {
  link: '**Как сдать:** нажмите «Сдать» и вставьте ссылку в поле «Ссылка» (доступ «Читатель» для всех, у кого есть ссылка).',
  file: '**Как сдать:** нажмите «Сдать» и приложите файл (или ссылку на него в Google Диске).',
};

function assignmentDescription(a) {
  const parts = [];
  if (a.templates?.length) {
    const list = a.templates.map((t) => `- [${t.title}](${t.copyUrl}) — откройте ссылку и нажмите «Создать копию»`).join('\n');
    parts.push(`**Шаблон${a.templates.length > 1 ? 'ы' : ''}:**\n${list}`);
  }
  parts.push(a.description);
  parts.push(DELIVERABLE[a.deliverable] || DELIVERABLE.link);
  return parts.join('\n\n');
}

async function upsertMaterial(tx, lessonId, url, title, type, order) {
  const m = await tx.lessonMaterial.findFirst({ where: { lessonId, url } });
  if (!m) { await tx.lessonMaterial.create({ data: { lessonId, url, title, type, order } }); bump('materials.created'); return; }
  if (m.title !== title || m.type !== type || m.order !== order) {
    await tx.lessonMaterial.update({ where: { id: m.id }, data: { title, type, order } });
    bump('materials.updated');
  } else bump('materials.unchanged');
}

const TEMPLATE_TYPE = { spreadsheets: 'SPREADSHEET', document: 'DOCUMENT', presentation: 'SLIDES' };

// ---------- main ----------
async function main() {
  console.log(`== Импорт курса «${bundle.courseSlug}» из ${bundlePath}`);
  console.log(`   БД: ${dbHost} | режим: ${DRY ? 'DRY-RUN (без изменений)' : 'ЗАПИСЬ'}${PRUNE ? ' + PRUNE' : ''}`);
  const course = await prisma.course.findUnique({ where: { slug: bundle.courseSlug } });
  if (!course) throw new Error(`Курс со slug '${bundle.courseSlug}' не найден`);
  const courseId = course.id;

  // --- match lessons ---
  const dbLessons = await prisma.lesson.findMany({ where: { courseId }, orderBy: { order: 'asc' } });
  const byMark = new Map();
  for (const l of dbLessons) {
    const m = l.teacherGuide?.match(MARK_RE);
    if (m && !byMark.has(m[1])) byMark.set(m[1], l);
  }
  const used = new Set([...byMark.values()].map((l) => l.id));
  const matched = new Map();
  for (const bl of bundle.lessons) {
    let l = byMark.get(bl.num);
    if (!l) {
      l = dbLessons.find((x) => !used.has(x.id) && !MARK_RE.test(x.teacherGuide || '') && x.titleRu.trim() === bl.titleRu.trim());
      if (l) { used.add(l.id); console.log(`  ~ урок ${bl.num}: принят существующий «${l.titleRu}» (${l.id})`); }
    }
    if (l) matched.set(bl.num, l);
  }

  // --- AI tutor config ---
  await step(async (tx) => {
    const t = bundle.tutor || { locale: 'ru', isEnabled: true };
    await tx.aiTutorConfig.upsert({
      where: { courseId },
      create: { courseId, isEnabled: t.isEnabled !== false, locale: t.locale || 'ru' },
      update: { isEnabled: t.isEnabled !== false, locale: t.locale || 'ru' },
    });
    bump('tutorConfig.upserted');
  });

  // --- lessons ---
  const lessonIds = new Map(); // num -> id (null in dry-run for new lessons)
  for (const bl of bundle.lessons) {
    const label = `${bl.num} ${bl.titleRu}`;
    const existing = matched.get(bl.num);
    await step(async (tx) => {
      // The FutureMart block (scripts/import-futuremart-tasks.ts) is kept: it has its own import.
      const fmBlock = existing?.teacherGuide?.match(/<!-- futuremart:start -->[\s\S]*?<!-- futuremart:end -->/)?.[0];
      const guide = `${MARK(bl.num)}\n${bl.teacherGuide || ''}`.trim() + (fmBlock ? `\n\n${fmBlock}\n` : '');
      const data = {
        titleRu: bl.titleRu, titleAz: bl.titleAz, titleEn: bl.titleEn,
        order: bl.order, isPublished: true, teacherGuide: guide,
        ...(bl.descRu ? { descRu: bl.descRu } : {}),
      };
      const lesson = existing
        ? await tx.lesson.update({ where: { id: existing.id }, data })
        : await tx.lesson.create({ data: { courseId, ...data } });
      bump(existing ? 'lessons.updated' : 'lessons.created');
      lessonIds.set(bl.num, lesson.id);

      // materials: slides + assignment templates
      let mOrder = 0;
      if (bl.slidesUrl) {
        // an imported presentation link that was replaced in slides_urls.json is removed
        const stale = await tx.lessonMaterial.deleteMany({
          where: { lessonId: lesson.id, type: 'SLIDES', title: { startsWith: 'Презентация: ' }, url: { not: bl.slidesUrl } },
        });
        if (stale.count) bump('materials.replacedSlides', stale.count);
        await upsertMaterial(tx, lesson.id, bl.slidesUrl, `Презентация: ${bl.num} ${bl.titleRu}`, 'SLIDES', mOrder++);
      }
      const seenTpl = new Set();
      for (const a of bl.assignments) for (const t of a.templates || []) {
        if (seenTpl.has(t.copyUrl)) continue;
        seenTpl.add(t.copyUrl);
        await upsertMaterial(tx, lesson.id, t.copyUrl, `${t.title} (сделать копию)`, TEMPLATE_TYPE[t.kind] || 'LINK', mOrder++);
      }

      // AI tutor material
      if (bl.tutorText) {
        const title = `Урок ${bl.num}: ${bl.titleRu}`;
        const tm = await tx.aiTutorMaterial.findFirst({ where: { courseId, lessonId: lesson.id, title } });
        const tdata = { content: bl.tutorText, sourceUrl: bl.slidesUrl || null, order: bl.order, notes: null };
        if (!tm) { await tx.aiTutorMaterial.create({ data: { courseId, lessonId: lesson.id, title, tags: [], ...tdata } }); bump('tutorMaterials.created'); }
        else if (tm.content !== tdata.content || tm.sourceUrl !== tdata.sourceUrl || tm.order !== tdata.order) {
          await tx.aiTutorMaterial.update({ where: { id: tm.id }, data: tdata }); bump('tutorMaterials.updated');
        } else bump('tutorMaterials.unchanged');
      }

      // assignments
      for (const a of bl.assignments) {
        const data = { title: a.title, description: assignmentDescription(a), maxScore: a.maxScore ?? 100, isActive: true, lessonId: lesson.id };
        const ex = await tx.assignment.findFirst({ where: { courseId, lessonId: lesson.id, title: a.title } });
        if (!ex) { await tx.assignment.create({ data: { courseId, ...data } }); bump('assignments.created'); }
        else { await tx.assignment.update({ where: { id: ex.id }, data }); bump('assignments.updated'); }
      }

      // lesson quiz
      if (bl.quiz?.questions?.length) {
        await upsertQuiz(tx, courseId, { kind: 'LESSON', lessonId: lesson.id, title: bl.quiz.title }, {
          title: bl.quiz.title, lessonId: lesson.id, kind: 'LESSON', category: null,
          description: `Квиз по уроку «${bl.num} ${bl.titleRu}». Проходной балл — 70%, попыток без ограничений.`,
          timeLimit: null, maxAttempts: 0, passingScore: 70, isActive: true, isPublished: true,
          showResults: true, shuffleQuestions: true, questionsPerAttempt: null,
        }, bl.quiz.questions, `квиз ${bl.num}`);
      }
    });
    const parts = [
      existing ? 'обновлён' : 'создан',
      bl.assignments.length ? `заданий ${bl.assignments.length}` : 'без задания',
      bl.quiz ? `квиз ${bl.quiz.questions.length} в.` : 'без квиза',
      bl.tutorText ? 'тьютор ✓' : 'тьютор —',
      bl.slidesUrl ? 'слайды ✓' : '',
    ].filter(Boolean);
    console.log(`  [${String(bl.order).padStart(2)}] ${label}: ${parts.join(', ')}`);
  }

  // --- practice ---
  // Module trainers are built from the lesson quizzes of the module: link every question to its lesson
  // (by type + text) so the LMS can draw only questions of lessons opened for the student's group.
  const sourceByText = new Map(); // textKey -> lesson num
  for (const bl of bundle.lessons) {
    for (const q of bl.quiz?.questions || []) {
      const k = textKey(q);
      if (!sourceByText.has(k)) sourceByText.set(k, bl.num);
    }
  }
  for (const p of bundle.practice || []) {
    if (!p.questions?.length) continue;
    if (p.category === 'materials') {
      let unlinked = 0;
      for (const q of p.questions) {
        const num = sourceByText.get(textKey(q));
        // In dry-run the lessons were rolled back, so their ids don't exist: skip the link there.
        q.sourceLessonId = DRY ? undefined : (num ? (lessonIds.get(num) ?? null) : null);
        if (!num) unlinked++;
      }
      if (unlinked) warn(`практика «${p.title}»: ${unlinked} вопросов не связаны с уроком (будут доступны всегда)`);
    }
    await step(async (tx) => {
      await upsertQuiz(tx, courseId, { kind: 'PRACTICE', category: p.category, title: p.title }, {
        title: p.title, description: p.description || null, lessonId: null, kind: 'PRACTICE', category: p.category,
        timeLimit: null, maxAttempts: 0, passingScore: null, isActive: true, isPublished: true,
        showResults: true, shuffleQuestions: true, questionsPerAttempt: p.questionsPerAttempt ?? null,
      }, p.questions, `практика «${p.title}»`);
    });
    console.log(`  PRACTICE «${p.title}» [${p.category}]: ${p.questions.length} в., в попытке ${p.questionsPerAttempt}`);
  }

  // --- exams ---
  for (const e of bundle.exams || []) {
    if (!e.questions?.length) continue;
    await step(async (tx) => {
      await upsertQuiz(tx, courseId, { kind: 'EXAM', title: e.title }, {
        title: e.title, description: e.description || null, lessonId: null, kind: 'EXAM', category: null,
        timeLimit: e.timeLimit ?? null, maxAttempts: e.maxAttempts ?? 2, passingScore: e.passingScore ?? 70,
        isActive: true, isPublished: true, showResults: true, shuffleQuestions: true,
        questionsPerAttempt: e.questionsPerAttempt ?? null,
      }, e.questions, `экзамен «${e.title}»`);
    });
    console.log(`  EXAM «${e.title}»: ${e.questions.length} в., в попытке ${e.questionsPerAttempt}, ${e.timeLimit} мин, ${e.passingScore}%, попыток ${e.maxAttempts}`);
  }

  // --- prune ---
  const keep = new Set([...matched.values()].map((l) => l.id));
  const extra = dbLessons.filter((l) => !keep.has(l.id));
  if (extra.length) {
    console.log(`== Уроки курса вне бандла: ${extra.length}${PRUNE ? '' : ' (для удаления запустите с --prune)'}`);
    for (const l of extra) {
      const [progress, comments, grades, subs, attempts] = await Promise.all([
        prisma.lessonProgress.count({ where: { lessonId: l.id } }),
        prisma.teacherComment.count({ where: { lessonId: l.id } }),
        prisma.grade.count({ where: { lessonId: l.id } }),
        prisma.assignmentSubmission.count({ where: { assignment: { lessonId: l.id } } }),
        prisma.quizAttempt.count({ where: { quiz: { lessonId: l.id } } }),
      ]);
      const deps = { progress, comments, grades, submissions: subs, attempts };
      const busy = Object.entries(deps).filter(([, v]) => v > 0);
      const tag = `«${l.titleRu}» (order ${l.order}, ${l.id})`;
      if (!PRUNE) { console.log(`  - ${tag}${busy.length ? ` — есть данные: ${busy.map(([k, v]) => `${k}=${v}`).join(', ')}` : ''}`); continue; }
      if (busy.length) {
        warn(`урок ${tag} НЕ удалён — есть данные: ${busy.map(([k, v]) => `${k}=${v}`).join(', ')}; перенесён в конец списка`);
        bump('lessons.pruneSkipped');
        // keep it (and its data), but move it after the imported lessons so the order numbers don't collide
        if (l.order <= bundle.lessons.length) await step((tx) => tx.lesson.update({ where: { id: l.id }, data: { order: 1000 + l.order } }));
        continue;
      }
      await step(async (tx) => {
        await tx.assignment.deleteMany({ where: { lessonId: l.id } });
        await tx.quiz.deleteMany({ where: { lessonId: l.id } });
        await tx.aiTutorMaterial.deleteMany({ where: { lessonId: l.id } });
        await tx.lesson.delete({ where: { id: l.id } });
      });
      bump('lessons.pruned');
      console.log(`  x удалён ${tag}`);
    }
  }

  // --- summary ---
  console.log('== Итог операций' + (DRY ? ' (DRY-RUN, откатено)' : '') + ':');
  for (const k of Object.keys(stats).sort()) console.log(`   ${k}: ${stats[k]}`);
  const [lessons, published, asg, quizzes, qq, mats, tmats, cfg] = await Promise.all([
    prisma.lesson.count({ where: { courseId } }),
    prisma.lesson.count({ where: { courseId, isPublished: true } }),
    prisma.assignment.count({ where: { courseId } }),
    prisma.quiz.groupBy({ by: ['kind'], where: { courseId }, _count: true }),
    prisma.quizQuestion.count({ where: { quiz: { courseId } } }),
    prisma.lessonMaterial.count({ where: { lesson: { courseId } } }),
    prisma.aiTutorMaterial.count({ where: { courseId } }),
    prisma.aiTutorConfig.findUnique({ where: { courseId } }),
  ]);
  console.log('== Состояние курса в БД:');
  console.log(`   уроков: ${lessons} (опубликовано ${published}) | заданий: ${asg} | материалов уроков: ${mats} | материалов тьютора: ${tmats}`);
  console.log(`   квизы: ${quizzes.map((q) => `${q.kind}=${q._count}`).join(', ') || '—'} | вопросов: ${qq}`);
  console.log(`   ИИ-тьютор: ${cfg ? `isEnabled=${cfg.isEnabled}, locale=${cfg.locale}` : 'нет конфига'}`);
  if (warnings.length) { console.log(`== Предупреждения (${warnings.length}):`); for (const w of warnings) console.log(`   ! ${w}`); }
  const miss = bundle.missing || {};
  const missLine = Object.entries(miss).filter(([, v]) => v?.length).map(([k, v]) => `${k}=${v.length}`).join(', ');
  if (missLine) console.log(`== В бандле не хватает: ${missLine}`);
}

main()
  .catch((e) => { console.error('ОШИБКА:', e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
