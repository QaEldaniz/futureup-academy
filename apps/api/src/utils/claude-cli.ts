/**
 * LOCAL-TESTING-ONLY AI provider: runs prompts through the Claude Code CLI in headless mode
 * (`claude -p`) so the owner can exercise every AI feature with a personal Claude subscription
 * instead of the paid API key.
 *
 * Enabled with AI_PROVIDER=claude-cli. It is HARD-DISABLED in production (see isClaudeCliEnabled):
 * the subscription must never serve real students.
 *
 * The adapter implements only the subset of the Anthropic SDK the routes use:
 *   - messages.create({ model, system?, messages })  → { content: [{type:'text', text}], stop_reason, usage }
 *   - messages.stream({ ... }) → emitter with .on('text' | 'end' | 'error') and finalMessage()
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

const TIMEOUT_MS = Number(process.env.CLAUDE_CLI_TIMEOUT_MS) || 120_000;

/* ------------------------------------------------------------------ */
/* Switch + production guard                                           */
/* ------------------------------------------------------------------ */

const PROD_HOST_RE = /(^|[/.])futureup(academy)?\.az\b/i;

function looksLikeProduction(): string | null {
  if (process.env.NODE_ENV === 'production') return 'NODE_ENV=production';
  if (process.env.pm_id !== undefined) return 'running under pm2';
  for (const k of ['SITE_URL', 'API_URL', 'FRONTEND_URL']) {
    if (PROD_HOST_RE.test(process.env[k] || '')) return `${k} points to the production domain`;
  }
  return null;
}

let decided: boolean | null = null;

/** true only when AI_PROVIDER=claude-cli AND the process does not look like production. */
export function isClaudeCliEnabled(log: (msg: string) => void = console.warn): boolean {
  if (decided !== null) return decided;
  if ((process.env.AI_PROVIDER || '').toLowerCase() !== 'claude-cli') {
    decided = false;
    return decided;
  }
  const prod = looksLikeProduction();
  if (prod) {
    log(`[ai] AI_PROVIDER=claude-cli IGNORED (${prod}) — using the Anthropic API key. The CLI provider is for local testing only.`);
    decided = false;
  } else {
    log(`[ai] AI provider: claude-cli (binary: ${findClaudeBin() || 'NOT FOUND'}) — LOCAL TESTING ONLY`);
    decided = true;
  }
  return decided;
}

/* ------------------------------------------------------------------ */
/* Binary discovery: CLAUDE_BIN → `claude` in PATH → Claude desktop app */
/* ------------------------------------------------------------------ */

function isExecutableFile(p: string): boolean {
  try { return statSync(p).isFile(); } catch { return false; }
}

function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

/** Find `claude` inside ~/Library/Application Support/Claude/claude-code/<highest version>/… */
function findDesktopBundledClaude(): string | null {
  const root = join(homedir(), 'Library', 'Application Support', 'Claude', 'claude-code');
  let versions: string[];
  try { versions = readdirSync(root).filter((v) => /^\d+(\.\d+)*$/.test(v)); } catch { return null; }
  versions.sort(compareVersions).reverse();
  for (const v of versions) {
    // Layout: <ver>/<hash>/claude.app/Contents/MacOS/claude (search a few levels deep).
    const stack: Array<{ dir: string; depth: number }> = [{ dir: join(root, v), depth: 0 }];
    while (stack.length) {
      const { dir, depth } = stack.pop()!;
      let entries: string[];
      try { entries = readdirSync(dir); } catch { continue; }
      for (const e of entries) {
        const p = join(dir, e);
        if (e === 'claude' && isExecutableFile(p)) return p;
        if (depth < 5) {
          try { if (statSync(p).isDirectory()) stack.push({ dir: p, depth: depth + 1 }); } catch {}
        }
      }
    }
  }
  return null;
}

let cachedBin: string | null | undefined;

export function findClaudeBin(): string | null {
  if (cachedBin !== undefined) return cachedBin;
  const fromEnv = process.env.CLAUDE_BIN;
  if (fromEnv && isExecutableFile(fromEnv)) return (cachedBin = fromEnv);
  for (const dir of (process.env.PATH || '').split(delimiter)) {
    if (!dir) continue;
    const p = join(dir, 'claude');
    if (isExecutableFile(p)) return (cachedBin = p);
  }
  return (cachedBin = findDesktopBundledClaude());
}

/* ------------------------------------------------------------------ */
/* Prompt + args                                                       */
/* ------------------------------------------------------------------ */

type Role = 'user' | 'assistant';
export interface CliMessage { role: Role; content: unknown }
export interface CliRequest {
  model?: string;
  system?: unknown;
  messages: CliMessage[];
  [k: string]: unknown; // max_tokens, output_config … are accepted and ignored
}

function contentToText(c: unknown): string {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((b: any) => (b?.type === 'text' ? b.text : '')).join('');
  return '';
}

/** Prior turns become a plain transcript; the last user message is the actual request. */
export function serializeMessages(messages: CliMessage[]): string {
  if (messages.length === 1) return contentToText(messages[0].content);
  const last = messages[messages.length - 1];
  const prior = messages.slice(0, -1);
  const transcript = prior
    .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${contentToText(m.content)}`)
    .join('\n\n');
  return `Conversation so far:\n\n${transcript}\n\n---\nReply as the Assistant to the latest user message below. Output only the reply text.\n\nUser: ${contentToText(last.content)}`;
}

/** Map an API model id to a CLI alias (claude-opus-5 → opus …); CLAUDE_CLI_MODEL overrides API ids, a bare alias overrides everything. */
function cliModel(model?: string): string | null {
  const m = (model || '').toLowerCase();
  // A bare alias is an explicit pick from the local model selector (testModel) — it wins.
  if (m === 'opus' || m === 'sonnet' || m === 'haiku') return m;
  if (process.env.CLAUDE_CLI_MODEL) return process.env.CLAUDE_CLI_MODEL;
  if (m.includes('opus')) return 'opus';
  if (m.includes('sonnet')) return 'sonnet';
  if (m.includes('haiku')) return 'haiku';
  return null; // CLI default
}

/** Minimal env: no DB URLs / JWT secrets / API keys leak into the child, and the subscription (OAuth) is used. */
function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const k of ['HOME', 'PATH', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'TMPDIR']) {
    if (process.env[k]) env[k] = process.env[k];
  }
  env.LANG = env.LANG || 'en_US.UTF-8';
  env.CLAUDE_CODE_DISABLE_CLAUDE_MDS = '1'; // don't inject the owner's CLAUDE.md files
  env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = '1';
  env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1';
  return env;
}

export class ClaudeCliError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.name = 'ClaudeCliError';
    this.status = status;
  }
}

export interface CliFinal {
  id: string;
  type: 'message';
  role: 'assistant';
  model: string;
  content: Array<{ type: 'text'; text: string }>;
  stop_reason: string | null;
  stop_sequence: null;
  usage: { input_tokens: number; output_tokens: number };
}

function toFinal(text: string, model: string, result: any): CliFinal {
  const u = result?.usage || {};
  const sr = result?.stop_reason;
  return {
    id: String(result?.session_id || `cli_${Date.now()}`),
    type: 'message',
    role: 'assistant',
    model,
    content: [{ type: 'text', text }],
    // The CLI reports stop_sequence/end_turn for normal answers; keep the API's vocabulary.
    stop_reason: sr === 'max_tokens' || sr === 'refusal' ? sr : 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: Number(u.input_tokens) || 0, output_tokens: Number(u.output_tokens) || 0 },
  };
}

/**
 * Run one prompt through the CLI. When onText is given, uses stream-json and forwards text
 * deltas as they arrive; otherwise uses --output-format json.
 */
export function runClaudeCli(req: CliRequest, onText?: (t: string) => void, signal?: AbortSignal): Promise<CliFinal> {
  return new Promise((resolve, reject) => {
    const bin = findClaudeBin();
    if (!bin) {
      reject(new ClaudeCliError('Claude CLI not found. Set CLAUDE_BIN or install Claude Code (`claude` in PATH).', 503));
      return;
    }
    // Empty scratch dir as cwd: the CLI cannot see the repo; the system prompt goes via a file (no argv size limit).
    const dir = mkdtempSync(join(tmpdir(), 'futureup-claude-cli-'));
    const cleanup = () => { try { rmSync(dir, { recursive: true, force: true }); } catch {} };

    const streaming = !!onText;
    const args = [
      '-p',
      '--output-format', streaming ? 'stream-json' : 'json',
      ...(streaming ? ['--verbose', '--include-partial-messages'] : []),
      '--tools', '',            // no built-in tools at all
      '--max-turns', '1',
      '--strict-mcp-config',    // no MCP servers
      '--setting-sources', '',  // ignore user/project/local settings (hooks, plugins …)
      '--disable-slash-commands',
      '--no-session-persistence',
    ];
    const system = contentToText(req.system);
    if (system) {
      const f = join(dir, 'system-prompt.txt');
      writeFileSync(f, system, 'utf8');
      args.push('--system-prompt-file', f);
    }
    const model = cliModel(req.model);
    if (model) args.push('--model', model);

    const child = spawn(bin, args, { cwd: dir, env: childEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    let settled = false;
    const finish = (err: Error | null, val?: CliFinal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      cleanup();
      if (err) reject(err); else resolve(val!);
    };
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      finish(new ClaudeCliError(`Claude CLI timed out after ${Math.round(TIMEOUT_MS / 1000)} s`, 504));
    }, TIMEOUT_MS);
    const onAbort = () => { child.kill('SIGTERM'); finish(new ClaudeCliError('Claude CLI request aborted', 499)); };
    signal?.addEventListener('abort', onAbort);

    let stdout = '';
    let stderr = '';
    let buf = '';
    let streamed = '';
    let result: any = null;

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (!streaming) { stdout += chunk; return; }
      buf += chunk;
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let ev: any;
        try { ev = JSON.parse(line); } catch { continue; }
        if (ev.type === 'stream_event' && ev.event?.type === 'content_block_delta' && ev.event.delta?.type === 'text_delta') {
          const t = String(ev.event.delta.text || '');
          if (t) { streamed += t; onText!(t); }
        } else if (ev.type === 'result') {
          result = ev;
        }
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (c: string) => { stderr += c; if (stderr.length > 8000) stderr = stderr.slice(-8000); });

    child.on('error', (e) => finish(new ClaudeCliError(`Failed to start Claude CLI: ${e.message}`, 503)));
    child.on('close', (code) => {
      if (settled) return;
      if (!streaming) {
        try { result = JSON.parse(stdout.trim().split('\n').filter(Boolean).pop() || 'null'); } catch { result = null; }
      } else if (buf.trim()) {
        try { const ev = JSON.parse(buf.trim()); if (ev.type === 'result') result = ev; } catch {}
      }
      if (!result) {
        finish(new ClaudeCliError(`Claude CLI exited with code ${code} without a result${stderr ? `: ${stderr.trim().slice(0, 500)}` : ''}`));
        return;
      }
      if (result.is_error) {
        const msg = String(result.result || result.subtype || 'unknown error');
        const auth = /auth|log ?in|oauth|credential|api key/i.test(msg);
        finish(new ClaudeCliError(
          auth ? `Claude CLI is not logged in (${msg}). Run \`claude\` and /login with your subscription.` : `Claude CLI error: ${msg}`,
          auth ? 503 : 502,
        ));
        return;
      }
      const text = streaming ? (streamed || String(result.result || '')) : String(result.result || '');
      finish(null, toFinal(text, req.model || model || 'claude-cli', result));
    });

    child.stdin.on('error', () => {}); // EPIPE if the CLI dies early — reported via 'close'
    child.stdin.end(serializeMessages(req.messages), 'utf8');
  });
}

/* ------------------------------------------------------------------ */
/* Anthropic-SDK-shaped adapter                                        */
/* ------------------------------------------------------------------ */

type Listener = (...args: any[]) => void;

/** Mimics the parts of the SDK's MessageStream the routes use: on('text'|'end'|'error'), finalMessage(). */
export class CliMessageStream {
  private listeners: Record<string, Listener[]> = {};
  private final: Promise<CliFinal>;
  private controller = new AbortController();

  constructor(req: CliRequest) {
    // Start on the next tick so callers can attach listeners synchronously (like the SDK).
    this.final = new Promise<void>((r) => setImmediate(r)).then(() =>
      runClaudeCli(req, (t) => this.emit('text', t, ''), this.controller.signal),
    );
    this.final.then(
      (msg) => { this.emit('message', msg); this.emit('finalMessage', msg); this.emit('end'); },
      (err) => { this.emit('error', err); },
    );
    this.final.catch(() => {}); // avoid unhandled rejection when nobody calls finalMessage()
  }

  on(event: string, cb: Listener): this {
    (this.listeners[event] ||= []).push(cb);
    return this;
  }

  private emit(event: string, ...args: any[]) {
    for (const cb of this.listeners[event] || []) {
      try { cb(...args); } catch (e) { console.error('[claude-cli] listener error', e); }
    }
  }

  finalMessage(): Promise<CliFinal> { return this.final; }
  async finalText(): Promise<string> { return (await this.final).content[0].text; }
  abort() { this.controller.abort(); }
}

export function createClaudeCliClient() {
  return {
    messages: {
      create: (req: CliRequest) => runClaudeCli(req),
      stream: (req: CliRequest) => new CliMessageStream(req),
    },
  };
}

/** Async iterator of text chunks — used by the public chat widget (Groq replacement). */
export async function* streamClaudeCliText(req: CliRequest): AsyncGenerator<string> {
  const queue: string[] = [];
  let done = false;
  let error: unknown = null;
  let wake: (() => void) | null = null;
  const notify = () => { const w = wake; wake = null; w?.(); };
  runClaudeCli(req, (t) => { queue.push(t); notify(); }).then(
    () => { done = true; notify(); },
    (e) => { error = e; done = true; notify(); },
  );
  while (true) {
    if (queue.length) { yield queue.shift()!; continue; }
    if (done) { if (error) throw error; return; }
    await new Promise<void>((r) => { wake = r; });
  }
}
