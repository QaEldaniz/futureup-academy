#!/usr/bin/env node
/**
 * «Сравнение ИИ» — local runner. Generates blind comparisons on the OWNER'S Mac with the owner's
 * Claude subscription (Claude Code CLI, `claude -p`) and stores them in the database, where teachers /
 * CEO / admins rate them on /admin/ai-compare and /lms/teacher/ai-compare. Production never calls the
 * AI for comparisons (AI_COMPARE_GENERATE is off there).
 *
 *   cd apps/api
 *   npm run ai:compare -- --questions questions.txt            # → production DB through an ssh tunnel
 *   npm run ai:compare -- --question "Чем тест-кейс отличается от чек-листа?" --locale ru --lesson 3
 *   npm run ai:compare -- --questions q.txt --dry-run           # generate + print, write nothing
 *   npm run ai:compare -- --questions q.txt --database-url postgresql://…/futureup_local   # local DB, no tunnel
 *
 * Questions file: one question per line, `<lessonNum | -> | <az|ru|en> | question`. Empty lines and lines
 * starting with # are skipped. lessonNum = Lesson.order in the course; "-" = course-level materials only.
 *
 * Options:
 *   --questions <file>     questions file (see above)
 *   --question "<text>"    a single question (with --locale, --lesson / --lesson-id)
 *   --locale <az|ru|en>    locale for --question (default az)
 *   --lesson <num>         lesson number (Lesson.order) for --question
 *   --lesson-id <id>       lesson id; used for every question that does not name a lesson
 *   --course <slug>        course slug (default qa-engineering)
 *   --owner-email <email>  SUPER_ADMIN the runs are recorded under (default: the first SUPER_ADMIN)
 *   --database-url <url>   use this DB directly (no tunnel). Env DATABASE_URL works the same way.
 *   --dry-run              generate and print, do not write
 *   --yes                  do not ask for confirmation before writing to the production DB
 *
 * Production DB: an ssh tunnel `ssh -N -L 15432:<db host>:<db port> root@89.167.76.104` is opened by the
 * script; the production DATABASE_URL is read over ssh into memory only, host:port are swapped for the
 * tunnel, and it is never printed. The tunnel is closed on exit / Ctrl+C.
 *
 * The tutor context (system prompt + lesson materials) is built by the same code as the student tutor
 * (src/utils/ai-compare.ts → buildTutorSystemPrompt). The CLI runs with no tools, no MCP, no settings,
 * no CLAUDE.md, in an empty temp dir, with a whitelisted environment; the question goes via stdin.
 *
 * Requires tsx (the npm script runs `tsx scripts/ai-compare-run.mjs`).
 */
import { spawn, execFile } from 'node:child_process';
import { readFileSync, existsSync, mkdtempSync, rmSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { randomInt } from 'node:crypto';
import net from 'node:net';
import readline from 'node:readline';
import { PrismaClient } from '@prisma/client';
// apps/api is CommonJS: tsx loads the TypeScript module as CJS, so take its exports from the namespace / default.
const aicNs = await import('../src/utils/ai-compare.ts');
const aic = aicNs.COMPARE_MODELS ? aicNs : aicNs.default;
const { buildCompareContext, COMPARE_MODELS, LABELS, shuffled } = aic;

const PROD_SSH = 'root@89.167.76.104';
const PROD_ENV_FILE = '/root/app/apps/api/.env';
const TUNNEL_PORT = 15432;
const CLI_TIMEOUT_MS = Number(process.env.CLAUDE_CLI_TIMEOUT_MS) || 240_000;

/* ------------------------------------------------------------------ */
/* Args                                                                */
/* ------------------------------------------------------------------ */

function parseArgs(argv) {
  const o = { course: 'qa-engineering', locale: 'az' };
  const flags = new Set(['dry-run', 'yes', 'help']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new Error(`Unexpected argument: ${a}`);
    const k = a.slice(2);
    if (flags.has(k)) { o[k] = true; continue; }
    const v = argv[++i];
    if (v === undefined) throw new Error(`Missing value for ${a}`);
    o[k] = v;
  }
  return o;
}

const LOCALES = new Set(['az', 'ru', 'en']);

function readQuestions(opts) {
  const out = [];
  if (opts.question) {
    if (!LOCALES.has(opts.locale)) throw new Error('--locale must be az, ru or en');
    out.push({ lessonNum: opts.lesson ? Number(opts.lesson) : null, locale: opts.locale, question: opts.question.trim() });
  }
  if (opts.questions) {
    const lines = readFileSync(resolve(process.cwd(), opts.questions), 'utf8').split(/\r?\n/);
    lines.forEach((raw, i) => {
      const line = raw.trim();
      if (!line || line.startsWith('#')) return;
      const parts = line.split('|');
      if (parts.length < 3) throw new Error(`${opts.questions}:${i + 1}: expected "<lessonNum|-> | <az|ru|en> | question"`);
      const [ln, loc, ...rest] = parts;
      const lessonTok = ln.trim();
      const locale = loc.trim().toLowerCase();
      const question = rest.join('|').trim();
      if (!LOCALES.has(locale)) throw new Error(`${opts.questions}:${i + 1}: locale must be az, ru or en`);
      if (lessonTok !== '-' && !/^\d+$/.test(lessonTok)) throw new Error(`${opts.questions}:${i + 1}: lesson must be a number or "-"`);
      if (!question) throw new Error(`${opts.questions}:${i + 1}: empty question`);
      out.push({ lessonNum: lessonTok === '-' ? null : Number(lessonTok), locale, question });
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Claude CLI                                                          */
/* ------------------------------------------------------------------ */

const isFile = (p) => { try { return statSync(p).isFile(); } catch { return false; } };
const cmpVer = (a, b) => {
  const pa = a.split('.').map(Number); const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
  return 0;
};

function findClaudeBin() {
  if (process.env.CLAUDE_BIN) {
    if (isFile(process.env.CLAUDE_BIN)) return process.env.CLAUDE_BIN;
    throw new Error(`CLAUDE_BIN does not point to a file: ${process.env.CLAUDE_BIN}`);
  }
  for (const dir of (process.env.PATH || '').split(delimiter)) {
    if (dir && isFile(join(dir, 'claude'))) return join(dir, 'claude');
  }
  // Copy bundled with the Claude desktop app: ~/Library/Application Support/Claude/claude-code/<highest version>/…/claude
  const root = join(homedir(), 'Library', 'Application Support', 'Claude', 'claude-code');
  let versions = [];
  try { versions = readdirSync(root).filter((v) => /^\d+(\.\d+)*$/.test(v)).sort(cmpVer).reverse(); } catch {}
  for (const v of versions) {
    const stack = [{ dir: join(root, v), depth: 0 }];
    while (stack.length) {
      const { dir, depth } = stack.pop();
      let entries = [];
      try { entries = readdirSync(dir); } catch { continue; }
      for (const e of entries) {
        const p = join(dir, e);
        if (e === 'claude' && isFile(p)) return p;
        if (depth < 5) { try { if (statSync(p).isDirectory()) stack.push({ dir: p, depth: depth + 1 }); } catch {} }
      }
    }
  }
  return null;
}

function childEnv() {
  const env = {};
  for (const k of ['HOME', 'PATH', 'USER', 'LANG', 'TMPDIR', 'SHELL']) if (process.env[k]) env[k] = process.env[k];
  env.LANG = env.LANG || 'en_US.UTF-8';
  env.CLAUDE_CODE_DISABLE_CLAUDE_MDS = '1';
  return env;
}

const AUTH_RE = /(not logged in|log ?in|\/login|auth(entication)?|oauth|credential|invalid api key|unauthori[sz]ed)/i;

class CliAuthError extends Error {}

/** One tutor answer through the CLI. Resolves { text, latencyMs, actualModel }. */
function runCli(bin, model, systemPrompt, question) {
  return new Promise((resolveP, reject) => {
    // Empty cwd for the CLI; the system prompt lives in a separate temp dir
    const dir = mkdtempSync(join(tmpdir(), 'futureup-ai-compare-cwd-'));
    const promptDir = mkdtempSync(join(tmpdir(), 'futureup-ai-compare-prompt-'));
    const cleanup = () => {
      for (const d of [dir, promptDir]) { try { rmSync(d, { recursive: true, force: true }); } catch {} }
    };
    const sp = join(promptDir, 'system-prompt.txt');
    writeFileSync(sp, systemPrompt, 'utf8');
    const args = [
      '-p', '--output-format', 'json',
      '--model', model.cliAlias,
      '--tools', '',
      '--max-turns', '1',
      '--strict-mcp-config',
      '--setting-sources', '',
      '--disable-slash-commands',
      '--no-session-persistence',
      '--system-prompt-file', sp,
    ];
    if (model.effort) args.push('--effort', model.effort); // same effort as the tutor (Haiku has none)
    const started = Date.now();
    const child = spawn(bin, args, { cwd: dir, env: childEnv(), stdio: ['pipe', 'pipe', 'pipe'], shell: false });
    let out = '';
    let err = '';
    let done = false;
    const finish = (e, v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      cleanup();
      if (e) reject(e); else resolveP(v);
    };
    const timer = setTimeout(() => { child.kill('SIGTERM'); finish(new Error(`CLI timed out after ${CLI_TIMEOUT_MS / 1000}s`)); }, CLI_TIMEOUT_MS);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => finish(new Error(`Cannot start Claude CLI (${bin}): ${e.message}`)));
    child.on('close', (code) => {
      const latencyMs = Date.now() - started;
      let res = null;
      try { res = JSON.parse(out.trim().split('\n').filter(Boolean).pop() || ''); } catch {}
      const msg = (res && typeof res.result === 'string' ? res.result : '') || err.trim() || out.trim();
      if (!res || res.is_error || code !== 0) {
        if (AUTH_RE.test(msg)) return finish(new CliAuthError('Claude CLI is not logged in — выполните `claude auth login` и запустите снова.'));
        return finish(new Error(`CLI error (exit ${code}): ${msg.slice(0, 400) || 'no output'}`));
      }
      const text = String(res.result || '').trim();
      if (!text) return finish(new Error('CLI returned an empty answer'));
      const actualModel = res.modelUsage ? Object.keys(res.modelUsage).join(',') : null;
      finish(null, { text, latencyMs, actualModel });
    });
    child.stdin.end(question);
  });
}

/* ------------------------------------------------------------------ */
/* Production DB through an ssh tunnel                                 */
/* ------------------------------------------------------------------ */

let tunnel = null;
function closeTunnel() {
  if (tunnel && tunnel.exitCode === null) { try { tunnel.kill('SIGTERM'); } catch {} }
  tunnel = null;
}

function sshRead(cmd) {
  return new Promise((res, rej) => {
    execFile('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', PROD_SSH, cmd], { timeout: 30_000, maxBuffer: 1 << 20 }, (e, stdout) => {
      if (e) return rej(new Error(`ssh to ${PROD_SSH} failed (exit ${e.code ?? '?'})`)); // stderr not echoed
      res(stdout);
    });
  });
}

function waitForPort(port, ms) {
  const deadline = Date.now() + ms;
  return new Promise((res, rej) => {
    const attempt = () => {
      if (tunnel && tunnel.exitCode !== null) return rej(new Error('ssh tunnel exited (is local port 15432 free?)'));
      const s = net.connect(port, '127.0.0.1');
      s.once('connect', () => { s.destroy(); res(); });
      s.once('error', () => { s.destroy(); if (Date.now() > deadline) rej(new Error('ssh tunnel did not come up')); else setTimeout(attempt, 300); });
    };
    attempt();
  });
}

async function productionDatabaseUrl() {
  const line = (await sshRead(`grep ^DATABASE_URL= ${PROD_ENV_FILE}`)).trim().split('\n')[0] || '';
  const raw = line.replace(/^DATABASE_URL=/, '').trim().replace(/^["']|["']$/g, '');
  let u;
  try { u = new URL(raw); } catch { throw new Error('Could not parse the production DATABASE_URL'); }
  const dbHost = u.hostname || '127.0.0.1';
  const dbPort = u.port || '5432';
  const busy = await new Promise((res) => {
    const s = net.connect(TUNNEL_PORT, '127.0.0.1');
    s.once('connect', () => { s.destroy(); res(true); });
    s.once('error', () => { s.destroy(); res(false); });
  });
  if (busy) throw new Error(`Local port ${TUNNEL_PORT} is already in use — close the old tunnel first`);
  tunnel = spawn('ssh', ['-N', '-o', 'ExitOnForwardFailure=yes', '-o', 'BatchMode=yes', '-L', `${TUNNEL_PORT}:${dbHost === 'localhost' ? '127.0.0.1' : dbHost}:${dbPort}`, PROD_SSH], {
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  await waitForPort(TUNNEL_PORT, 20_000);
  u.hostname = '127.0.0.1';
  u.port = String(TUNNEL_PORT);
  return u.toString();
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

const ask = (q) => new Promise((res) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.question(q, (a) => { rl.close(); res(a.trim().toLowerCase()); });
});

const fmtSec = (ms) => `${(ms / 1000).toFixed(1)}s`;

let secrets = [];
const scrub = (s) => secrets.reduce((acc, x) => (x ? acc.split(x).join('***') : acc), String(s));

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || (!opts.question && !opts.questions)) {
    console.log('Usage: npm run ai:compare -- (--questions <file> | --question "<text>" [--locale az|ru] [--lesson N]) [--course slug] [--lesson-id id] [--owner-email e] [--database-url url] [--dry-run] [--yes]');
    process.exit(opts.help ? 0 : 2);
  }
  const questions = readQuestions(opts);
  if (!questions.length) throw new Error('No questions');

  const bin = findClaudeBin();
  if (!bin) throw new Error('Claude CLI not found: set CLAUDE_BIN or install Claude Code (`claude` in PATH).');

  const explicitUrl = opts['database-url'] || process.env.DATABASE_URL;
  const toProduction = !explicitUrl;
  console.log(`Claude CLI: ${bin}`);
  console.log(`Database:   ${toProduction ? `PRODUCTION via ssh tunnel (${PROD_SSH})` : 'explicit DATABASE_URL / --database-url'}`);
  console.log(`Mode:       ${opts['dry-run'] ? 'dry run (nothing is written)' : 'write'}`);
  console.log(`Questions:  ${questions.length} × ${COMPARE_MODELS.length} models\n`);

  const url = toProduction ? await productionDatabaseUrl() : explicitUrl;
  secrets = [url, explicitUrl].filter(Boolean);
  const prisma = new PrismaClient({ datasourceUrl: url });
  try {
    const course = await prisma.course.findUnique({ where: { slug: opts.course }, select: { id: true, titleEn: true } });
    if (!course) throw new Error(`Course with slug '${opts.course}' not found`);
    const lessons = await prisma.lesson.findMany({ where: { courseId: course.id }, select: { id: true, order: true, titleEn: true } });
    if (opts['lesson-id'] && !lessons.some((l) => l.id === opts['lesson-id'])) throw new Error(`--lesson-id is not a lesson of '${opts.course}'`);

    const owner = opts['owner-email']
      ? await prisma.user.findFirst({ where: { email: opts['owner-email'].toLowerCase().trim(), role: 'SUPER_ADMIN' }, select: { id: true, email: true } })
      : await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN', isActive: true }, orderBy: { createdAt: 'asc' }, select: { id: true, email: true } });
    if (!owner) throw new Error(opts['owner-email'] ? `No SUPER_ADMIN with e-mail ${opts['owner-email']}` : 'No SUPER_ADMIN user found');

    // Resolve lessons first, so a typo fails before any generation
    const plan = questions.map((q, i) => {
      let lessonId = opts['lesson-id'] || null;
      if (q.lessonNum !== null) {
        const l = lessons.find((x) => x.order === q.lessonNum);
        if (!l) throw new Error(`Question ${i + 1}: lesson #${q.lessonNum} not found in '${opts.course}'`);
        lessonId = l.id;
      }
      const lesson = lessons.find((x) => x.id === lessonId);
      return { ...q, lessonId, lessonTitle: lesson ? `#${lesson.order} ${lesson.titleEn}` : '(course-level)' };
    });

    console.log(`Course: ${course.titleEn} · owner: ${owner.email}`);
    if (toProduction && !opts['dry-run'] && !opts.yes) {
      const a = await ask(`Generate and WRITE ${plan.length} comparison(s) to the PRODUCTION database? [y/N] `);
      if (a !== 'y' && a !== 'yes') { console.log('Cancelled.'); return; }
    }

    const summary = [];
    for (let i = 0; i < plan.length; i++) {
      const q = plan[i];
      console.log(`\n[${i + 1}/${plan.length}] (${q.locale}) ${q.lessonTitle}\n  Q: ${q.question}`);
      const ctx = await buildCompareContext(prisma, { courseId: course.id, lessonId: q.lessonId, question: q.question, locale: q.locale });
      if (!ctx) throw new Error('Course or lesson not found');
      console.log(`  context: ${ctx.materialsCount} material(s), ${ctx.systemPrompt.length} chars`);

      const answers = [];
      let failed = false;
      for (const m of COMPARE_MODELS) {
        process.stdout.write(`  ${m.id.padEnd(17)} … `);
        try {
          const r = await runCli(bin, m, ctx.systemPrompt, q.question);
          const warn = r.actualModel && !r.actualModel.includes(m.cliAlias) ? `  ⚠ CLI used ${r.actualModel}` : '';
          console.log(`${fmtSec(r.latencyMs)}, ${r.text.length} chars${r.actualModel ? ` [${r.actualModel}]` : ''}${warn}`);
          answers.push({ model: m.id, ...r });
        } catch (e) {
          if (e instanceof CliAuthError) throw e;
          console.log(`FAILED: ${e.message}`);
          failed = true;
          break;
        }
      }
      if (failed) { summary.push({ q, status: 'failed' }); continue; }

      if (opts['dry-run']) {
        for (const a of answers) console.log(`\n  ── ${a.model} ──\n${a.text.split('\n').map((l) => `  ${l}`).join('\n')}`);
        summary.push({ q, status: 'dry-run', answers });
        continue;
      }
      const order = shuffled(answers, randomInt);
      const run = await prisma.aiCompareRun.create({
        data: {
          userId: owner.id, userType: 'admin', courseId: course.id, lessonId: q.lessonId,
          question: q.question, locale: q.locale, source: 'subscription',
          promptChars: ctx.systemPrompt.length + q.question.length,
          answers: {
            create: order.map((a, k) => ({
              label: LABELS[k], model: a.model, text: a.text, latencyMs: a.latencyMs,
              inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, costUsd: null,
            })),
          },
        },
        select: { id: true },
      });
      console.log(`  saved run ${run.id}`);
      summary.push({ q, status: 'saved', answers, runId: run.id });
    }

    console.log('\n══════════ Summary ══════════');
    for (const s of summary) {
      const lat = s.answers ? s.answers.map((a) => `${a.model.replace('claude-', '')} ${fmtSec(a.latencyMs)}`).join(' · ') : '';
      console.log(`${s.status.padEnd(8)} (${s.q.locale}) ${s.q.question.slice(0, 60)}${s.q.question.length > 60 ? '…' : ''}${lat ? `\n         ${lat}` : ''}${s.runId ? `  → ${s.runId}` : ''}`);
    }
    const ok = summary.filter((s) => s.status !== 'failed').length;
    console.log(`\n${ok}/${summary.length} done${opts['dry-run'] ? ' (dry run)' : ''}.`);
    if (ok < summary.length) process.exitCode = 1;
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => { closeTunnel(); console.log('\nInterrupted.'); process.exit(130); });
}
process.on('exit', closeTunnel);

main()
  .catch((e) => {
    console.error(`\nError: ${scrub(e?.message || e)}`);
    process.exitCode = 1;
  })
  .finally(closeTunnel);
