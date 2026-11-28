#!/usr/bin/env node
/**
 * LOCAL ONLY: API + web, with every AI feature running on the owner's Claude subscription
 * (Claude Code CLI, `claude -p`) instead of the paid API keys.
 *
 *   npm run dev:subscription            # API :4000 (AI_PROVIDER=claude-cli), web :3100
 *
 * - ANTHROPIC_API_KEY / GROQ_API_KEY are forced empty (dotenv does not override them), so nothing
 *   can fall back to a paid key.
 * - CORS_ORIGINS allows http://localhost:3100 (and :3000).
 * - The model picker «Модель (локальный тест)» appears in the tutor chat and on the analytics pages.
 * Prerequisite: `claude auth login` once (subscription). Optional: CLAUDE_BIN=/path/to/claude.
 */
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WEB_PORT = process.env.WEB_PORT || '3100';
const API_PORT = process.env.API_PORT || '4000';

if (process.env.NODE_ENV === 'production' || process.env.pm_id !== undefined) {
  console.error('✖ dev:subscription — только для локальной разработки.');
  process.exit(2);
}

const apiEnv = {
  ...process.env,
  AI_PROVIDER: 'claude-cli',
  ANTHROPIC_API_KEY: '',
  GROQ_API_KEY: '',
  PORT: API_PORT,
  CORS_ORIGINS: `http://localhost:${WEB_PORT},http://127.0.0.1:${WEB_PORT},http://localhost:3000`,
  FRONTEND_URL: `http://localhost:${WEB_PORT}`,
};
const webEnv = { ...process.env, NEXT_PUBLIC_API_URL: `http://localhost:${API_PORT}` };

const procs = [];
function run(name, color, cmd, args, opts) {
  const p = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
  const prefix = `\x1b[${color}m[${name}]\x1b[0m `;
  const pipe = (stream, out) => {
    let buf = '';
    stream.on('data', (d) => {
      buf += d;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const l of lines) out.write(prefix + l + '\n');
    });
  };
  pipe(p.stdout, process.stdout);
  pipe(p.stderr, process.stderr);
  p.on('exit', (code, sig) => {
    console.log(`${prefix}exited (${sig || code})`);
    shutdown(code || 0);
  });
  procs.push(p);
  return p;
}

let stopping = false;
function shutdown(code) {
  if (stopping) return;
  stopping = true;
  for (const p of procs) if (p.exitCode === null) try { p.kill('SIGTERM'); } catch {}
  setTimeout(() => process.exit(code), 500);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

console.log(`AI via Claude subscription (claude-cli) — API http://localhost:${API_PORT}, web http://localhost:${WEB_PORT}`);
run('api', '35', 'npx', ['tsx', 'watch', 'src/server.ts'], { cwd: resolve(root, 'apps/api'), env: apiEnv });
run('web', '36', 'npx', ['next', 'dev', '--port', WEB_PORT], { cwd: resolve(root, 'apps/web'), env: webEnv });
