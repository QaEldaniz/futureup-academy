#!/usr/bin/env node
/**
 * Owner's local runner for the "heavy" AI jobs (per-student analytics + topics of AI-tutor questions).
 *
 * On production these jobs are disabled (AI_OFFLOAD_HEAVY=true → 403 AI_RUN_LOCALLY): they run here,
 * on the owner's Mac, through the Claude Code CLI and his Claude subscription, and write the results
 * into the production DB exactly like the website did (AiAnalyticsSnapshot, StudentAiProfile,
 * SiteSetting "_private.ai_topics:<courseId>").
 *
 *   npm run ai:analytics -- [--course <slug>] [--period week|month|lesson] [--only analytics|topics|all]
 *                           [--student <email>] [--days 30] [--model opus|sonnet|haiku] [--dry-run]
 *                           [--database-url <url>]   # skip the SSH tunnel (local DB testing)
 *
 * Without --database-url / DATABASE_URL it opens an SSH tunnel to the prod server, reads the prod
 * DATABASE_URL over SSH into memory only (never printed / written), and closes the tunnel at exit.
 * Runs with tsx (dev dependency) so it always uses the current TypeScript sources.
 */
import { spawn, execFile } from 'node:child_process';
import net from 'node:net';

const PROD_SSH = process.env.AI_RUNNER_SSH || 'root@89.167.76.104';
const PROD_ENV_FILE = '/root/app/apps/api/.env';

/* ---------------- args ---------------- */

function parseArgs(argv) {
  const o = { period: 'week', only: 'all', days: 30, dryRun: false, localPort: 15432 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) die(`Опция ${a} требует значение`);
      return v;
    };
    if (a === '--course') o.course = val();
    else if (a === '--period') o.period = val();
    else if (a === '--period-ref') o.periodRef = val();
    else if (a === '--only') o.only = val();
    else if (a === '--student') o.student = val();
    else if (a === '--days') o.days = Number(val());
    else if (a === '--model') o.model = val();
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--database-url') o.databaseUrl = val();
    else if (a === '--local-port') o.localPort = Number(val());
    else if (a === '-h' || a === '--help') { printHelp(); process.exit(0); }
    else die(`Неизвестная опция: ${a} (см. --help)`);
  }
  if (!['week', 'month', 'lesson'].includes(o.period)) die('--period: week | month | lesson');
  if (!['analytics', 'topics', 'lessons', 'all'].includes(o.only)) die('--only: analytics | topics | lessons | all');
  if (o.model && !['opus', 'sonnet', 'haiku'].includes(o.model)) die('--model: opus | sonnet | haiku');
  if (!(o.days >= 1 && o.days <= 365)) die('--days: 1..365');
  return o;
}

function printHelp() {
  console.log(`AI-аналитика через подписку Claude (локальный запуск владельца)

  npm run ai:analytics -- [опции]

  --course <slug>           один курс (по умолчанию все курсы с включённым ИИ-тьютором)
  --period week|month|lesson  период снимка аналитики (по умолчанию week)
  --period-ref <str>        метка периода (по умолчанию сегодняшняя дата)
  --only analytics|topics|lessons|all  что запускать (по умолчанию all; lessons = конспекты записей уроков,
                            ожидающие запуска локально — AWAITING_LOCAL, docs/live-lesson.md)
  --student <email>         только один студент (темы курса тогда не пересчитываются)
  --days <n>                окно вопросов для анализа тем (по умолчанию 30)
  --model opus|sonnet|haiku модель CLI (по умолчанию opus)
  --dry-run                 сгенерировать, но ничего не записывать в БД
  --database-url <url>      использовать эту БД вместо SSH-туннеля на прод (или env DATABASE_URL)
  --local-port <n>          локальный порт туннеля (по умолчанию 15432)`);
}

/* ---------------- secrets never leave memory ---------------- */

const secrets = new Set();
function addSecret(s) { if (s && s.length >= 4) secrets.add(s); }
function redact(text) {
  let t = String(text);
  for (const s of secrets) t = t.split(s).join('***');
  return t.replace(/postgres(ql)?:\/\/[^\s'"`]+/gi, 'postgresql://***');
}
class ExitSignal extends Error { constructor(code) { super('exit'); this.code = code; } }
/** Print and stop: throws, so nothing after die() runs; main().catch closes the tunnel and exits. */
function die(msg, code = 1) {
  console.error(`${code === 0 ? 'ℹ' : '✖'} ${redact(msg)}`);
  throw new ExitSignal(code);
}
function fatal(e) {
  if (e instanceof ExitSignal) return cleanupAndExit(e.code);
  console.error(`✖ Ошибка: ${redact(e?.stack || e)}`);
  cleanupAndExit(1);
}

/* ---------------- cleanup ---------------- */

let tunnel = null;
let prisma = null;
let exiting = false;
async function cleanup() {
  if (prisma) { try { await prisma.$disconnect(); } catch {} prisma = null; }
  if (tunnel && tunnel.exitCode === null) { try { tunnel.kill('SIGTERM'); } catch {} }
  tunnel = null;
}
function cleanupAndExit(code) {
  if (exiting) return;
  exiting = true;
  cleanup().finally(() => process.exit(code));
}
process.on('SIGINT', () => { console.error('\nПрервано (Ctrl+C) — закрываю туннель.'); cleanupAndExit(130); });
process.on('SIGTERM', () => cleanupAndExit(143));
process.on('uncaughtException', fatal);
process.on('unhandledRejection', fatal);
process.on('exit', () => { if (tunnel && tunnel.exitCode === null) try { tunnel.kill('SIGTERM'); } catch {} });

/* ---------------- DB connection ---------------- */

function sshRun(cmd) {
  return new Promise((resolve, reject) => {
    execFile('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', PROD_SSH, cmd],
      { maxBuffer: 1 << 20, timeout: 30_000 },
      (err, stdout) => (err ? reject(new Error(`ssh ${PROD_SSH} не удался (код ${err.code ?? '?'})`)) : resolve(stdout)));
  });
}

function waitForPort(port, child, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      if (child.exitCode !== null) return reject(new Error(`SSH-туннель завершился (код ${child.exitCode})`));
      const sock = net.connect(port, '127.0.0.1');
      sock.once('connect', () => { sock.destroy(); resolve(); });
      sock.once('error', () => {
        sock.destroy();
        if (Date.now() > deadline) reject(new Error('SSH-туннель не поднялся за 20 с'));
        else setTimeout(attempt, 300);
      });
    };
    attempt();
  });
}

async function prodDatabaseUrlViaTunnel(localPort) {
  console.log(`→ Читаю DATABASE_URL с ${PROD_SSH} (только в память)…`);
  const line = (await sshRun(`grep ^DATABASE_URL= ${PROD_ENV_FILE}`)).trim().split('\n')[0] || '';
  let raw = line.replace(/^DATABASE_URL=/, '').trim();
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) raw = raw.slice(1, -1);
  if (!raw) throw new Error(`DATABASE_URL не найден в ${PROD_ENV_FILE}`);
  addSecret(raw);
  let url;
  try { url = new URL(raw); } catch { throw new Error('DATABASE_URL на сервере не разобрался как URL'); }
  addSecret(decodeURIComponent(url.password));
  addSecret(url.password);
  const remoteHost = url.hostname || '127.0.0.1';
  const remotePort = url.port || '5432';
  console.log(`→ SSH-туннель 127.0.0.1:${localPort} → ${remoteHost}:${remotePort} на сервере…`);
  tunnel = spawn('ssh', [
    '-N', '-o', 'BatchMode=yes', '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=30',
    '-L', `127.0.0.1:${localPort}:${remoteHost}:${remotePort}`, PROD_SSH,
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  tunnel.stderr.on('data', (d) => process.stderr.write(`[ssh] ${redact(d)}`));
  await waitForPort(localPort, tunnel);
  url.hostname = '127.0.0.1';
  url.port = String(localPort);
  const local = url.toString();
  addSecret(local);
  return local;
}

/* ---------------- main ---------------- */

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  // Provider: the subscription CLI, never the paid API key.
  process.env.AI_PROVIDER = 'claude-cli';
  delete process.env.ANTHROPIC_API_KEY;
  if (process.env.NODE_ENV === 'production') die('Раннер запускается только локально (NODE_ENV=production).');

  let services, cli;
  try {
    services = await import('../src/services/ai-heavy.ts');
    services.lessonAi = await import('../src/services/lesson-ai.ts');
    cli = await import('../src/utils/claude-cli.ts');
  } catch (e) {
    die(`Не удалось загрузить сервисы (${e?.message}). Запускайте через: npm run ai:analytics -w apps/api`);
  }

  // Database: explicit URL (local testing) or the prod DB over an SSH tunnel.
  const explicitUrl = opts.databaseUrl || process.env.DATABASE_URL;
  let dbUrl;
  if (explicitUrl) {
    addSecret(explicitUrl);
    try { const u = new URL(explicitUrl); addSecret(u.password); addSecret(decodeURIComponent(u.password)); } catch {}
    dbUrl = explicitUrl;
    console.log('→ БД: из --database-url / DATABASE_URL (без туннеля)');
  } else {
    dbUrl = await prodDatabaseUrlViaTunnel(opts.localPort);
    console.log('→ БД: прод через SSH-туннель');
  }

  const { PrismaClient } = await import('@prisma/client');
  prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
  await prisma.$connect();
  // Prisma may have loaded apps/api/.env into process.env — make sure nothing points to the paid API.
  delete process.env.ANTHROPIC_API_KEY;
  process.env.AI_PROVIDER = 'claude-cli';

  if (!cli.isClaudeCliEnabled((m) => console.log(m))) {
    die('Провайдер claude-cli не активен (окружение похоже на прод: NODE_ENV / pm2 / SITE_URL). Раннер остановлен.');
  }
  if (!cli.findClaudeBin()) die('Claude CLI не найден. Установите Claude Code или задайте CLAUDE_BIN.');

  // Preflight: is the CLI logged in to the subscription?
  try {
    await cli.runClaudeCli({ model: 'haiku', messages: [{ role: 'user', content: 'Reply with exactly: OK' }] });
  } catch (e) {
    if (e?.status === 503) die(`Claude CLI не готов: ${e.message}\n  → выполните claude auth login (вход через подписку Claude)`);
    die(`Проверка Claude CLI не прошла: ${e?.message || e}`);
  }
  console.log('✓ Claude CLI отвечает (подписка)');

  // Courses
  let courses;
  if (opts.course) {
    const c = await prisma.course.findUnique({ where: { slug: opts.course }, select: { id: true, slug: true, titleEn: true } });
    if (!c) die(`Курс со slug «${opts.course}» не найден`);
    courses = [c];
  } else {
    const cfgs = await prisma.aiTutorConfig.findMany({
      where: { isEnabled: true }, select: { course: { select: { id: true, slug: true, titleEn: true } } },
    });
    courses = cfgs.map((x) => x.course).sort((a, b) => a.slug.localeCompare(b.slug));
  }
  if (opts.only === 'lessons') courses = []; // only the lesson-recording conspects
  else if (courses.length === 0) die('Нет курсов с включённым ИИ-тьютором.', 0);

  let studentIds;
  if (opts.student) {
    const s = await prisma.student.findUnique({ where: { email: opts.student }, select: { id: true, isTest: true } });
    if (!s) die(`Студент ${opts.student} не найден`);
    if (s.isTest) die(`${opts.student} — тестовый аккаунт (isTest), он исключён из аналитики`);
    studentIds = [s.id];
  }

  const runAnalytics = opts.only !== 'topics' && opts.only !== 'lessons';
  const runTopics = opts.only !== 'analytics' && opts.only !== 'lessons' && !opts.student;
  const runLessons = (opts.only === 'lessons' || opts.only === 'all') && !opts.student;
  if (opts.only !== 'analytics' && opts.student) console.log('ℹ С --student анализ тем курса пропускается.');
  if (opts.dryRun) console.log('ℹ DRY RUN — в БД ничего не записывается.');

  const summary = { courses: 0, analyzed: 0, failed: 0, failures: [], topicsOk: 0, topicsFailed: 0 };
  const t0 = Date.now();
  const log = { warn: (m) => console.warn(`  ⚠ ${redact(m)}`), error: (e, m) => console.error(`  ✖ ${redact(m)}: ${redact(e?.message || e)}`) };

  for (const course of courses) {
    summary.courses++;
    console.log(`\n=== ${course.slug} — ${course.titleEn} ===`);

    if (runAnalytics) {
      const results = await services.generateCourseAnalytics(prisma, {
        courseId: course.id, period: opts.period, periodRef: opts.periodRef,
        useChats: true, // the owner (SUPER_ADMIN) runs it → questions to the tutor are used, like on the site
        studentIds, dryRun: opts.dryRun, model: opts.model, log,
        onStudent: (r, i, total) => {
          const head = `  [${i + 1}/${total}] ${r.studentName}`;
          if (r.error) { summary.failed++; summary.failures.push(`${course.slug}: ${r.studentName}`); console.log(`${head} ✖ ${r.error}`); }
          else { summary.analyzed++; console.log(`${head} ✓ score ${r.overallScore ?? '—'}, ${r.engagement ?? '—'}`); }
        },
      });
      if (results.length === 0) console.log('  (нет активных студентов)');
    }

    if (runTopics) {
      try {
        const r = await services.analyzeCourseTopics(prisma, { courseId: course.id, days: opts.days, dryRun: opts.dryRun, model: opts.model });
        summary.topicsOk++;
        console.log(`  Темы: ${r.topics.length} тем по ${r.questionsAnalyzed} вопросам${r.truncated ? ' (ответ обрезан)' : ''}`);
        if (opts.dryRun) for (const tp of r.topics.slice(0, 5)) console.log(`    · ${tp.topic} (${tp.count ?? '?'})`);
      } catch (e) {
        summary.topicsFailed++;
        summary.failures.push(`${course.slug}: анализ тем`);
        console.error(`  ✖ Анализ тем: ${redact(e?.message || e)}`);
      }
    }
  }

  if (runLessons) {
    console.log('\n=== Записи уроков: конспекты (AWAITING_LOCAL) ===');
    const n = await services.lessonAi.processAwaitingLessonSummaries(prisma, {
      model: opts.model, dryRun: opts.dryRun,
      onItem: (r) => {
        if (r.ok) console.log(`  ✓ ${r.title}`);
        else { summary.failed++; summary.failures.push(`запись: ${r.title}`); console.log(`  ✖ ${r.title}: ${redact(r.error)}`); }
      },
    });
    if (!n) console.log('  (нет записей, ожидающих конспекта)');
  }

  console.log(`\n===== Итог (${Math.round((Date.now() - t0) / 1000)} с)${opts.dryRun ? ' — DRY RUN' : ''} =====`);
  console.log(`Курсов: ${summary.courses}`);
  if (runAnalytics) console.log(`Студентов проанализировано: ${summary.analyzed}, ошибок: ${summary.failed}`);
  if (runTopics) console.log(`Анализ тем: успешно ${summary.topicsOk}, ошибок ${summary.topicsFailed}`);
  if (summary.failures.length) console.log(`Не удалось:\n  - ${summary.failures.join('\n  - ')}`);
  cleanupAndExit(summary.failed || summary.topicsFailed ? 2 : 0);
}

main().catch(fatal);
