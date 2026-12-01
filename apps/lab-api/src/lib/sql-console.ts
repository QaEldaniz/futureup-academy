import { createHash } from 'node:crypto';
import pg from 'pg';
import type { PrismaClient } from '../db.js';
import { ApiError } from './errors.js';

/**
 * Read-only SQL console of a sandbox (lessons 2.12–2.15, SQL bugs of the catalog).
 *
 * Layers (each one alone already blocks writes / other tenants):
 *  1. validateSelect(): one SELECT / WITH … SELECT statement, no `;` in the middle, no dollar quoting,
 *     no data-modifying or session keywords, no system catalogs (pg_*, information_schema), ≤ 5000 chars;
 *     the query is then wrapped as `SELECT * FROM (<query>) AS fm_query LIMIT <rows + 1>` (a sub-select
 *     cannot contain a second statement, SELECT INTO or a data-modifying WITH).
 *  2. Connection as the dedicated role `futuremart_sql` (LAB_SQL_DATABASE_URL): SELECT on the views of
 *     schema sql_lab only, no access to the real tables in public; refused if it turns out to be a superuser
 *     or able to read public.users (misconfiguration guard).
 *  3. Transaction `READ ONLY`, `SET LOCAL statement_timeout`, `SET LOCAL search_path = sql_lab`, always rolled back.
 *  4. Tenant isolation: every view filters by sql_lab.current_tenant(), which trusts `app.tenant_id` only
 *     together with `app.tenant_sig` = sha256(secret:tenant:secret); the secret is readable by the app role only.
 */

export const SQL_MAX_LENGTH = 5000;
const CELL_MAX = 2000;

const FORBIDDEN: Array<[RegExp, string]> = [
  [/\b(insert|update|delete|merge|upsert|truncate)\b/i, 'Only reading is allowed: INSERT / UPDATE / DELETE are not available in the console'],
  [/\b(create|alter|drop|grant|revoke)\b/i, 'DDL and permissions are not available in the console'],
  [/\b(copy|call|do|execute|prepare|deallocate|lock|vacuum|analyze|cluster|reindex|refresh|listen|unlisten|notify|discard|checkpoint|load|import)\b/i, 'Only SELECT queries are allowed'],
  [/\b(set|reset|begin|commit|rollback|savepoint|set_config)\b/i, 'Session and transaction commands are not available in the console'],
  [/\binto\b/i, 'SELECT … INTO is not available: the console only reads'],
  [/\b(pg_\w*|information_schema|lo_\w+|dblink\w*|query_to_xml\w*|table_to_xml\w*|cursor_to_xml\w*|current_setting)\b/i, 'System catalogs and functions are not available: see the list of tables on the page'],
];

/**
 * Returns the statement to execute (comments blanked, trailing `;` removed) or throws ApiError(400).
 * Literals and quoted identifiers are tracked so `'; DROP'` inside a string is just a string,
 * while `"pg_sleep"(5)` (a quoted identifier) is still checked.
 */
export function validateSelect(raw: unknown): string {
  if (typeof raw !== 'string') throw new ApiError(400, 'VALIDATION_ERROR', 'query must be a string', 'query');
  if (raw.length > SQL_MAX_LENGTH) throw new ApiError(400, 'SQL_TOO_LONG', `The query is longer than ${SQL_MAX_LENGTH} characters`, 'query');
  if (/\u0000/.test(raw)) throw new ApiError(400, 'SQL_NOT_ALLOWED', 'The query contains a NUL character', 'query');

  // exec: what is sent to Postgres (comments → spaces); scan: same length, literals → spaces, identifiers unquoted.
  const exec: string[] = [];
  const scan: string[] = [];
  let i = 0;
  const n = raw.length;
  while (i < n) {
    const c = raw[i];
    const next = raw[i + 1];
    if (c === '-' && next === '-') {
      while (i < n && raw[i] !== '\n') {
        exec.push(' ');
        scan.push(' ');
        i++;
      }
      continue;
    }
    if (c === '/' && next === '*') {
      let depth = 0;
      while (i < n) {
        if (raw[i] === '/' && raw[i + 1] === '*') {
          depth++;
          exec.push(' ', ' ');
          scan.push(' ', ' ');
          i += 2;
        } else if (raw[i] === '*' && raw[i + 1] === '/') {
          depth--;
          exec.push(' ', ' ');
          scan.push(' ', ' ');
          i += 2;
          if (depth === 0) break;
        } else {
          exec.push(raw[i] === '\n' ? '\n' : ' ');
          scan.push(' ');
          i++;
        }
      }
      if (depth !== 0) throw new ApiError(400, 'SQL_SYNTAX', 'Unterminated /* comment */', 'query');
      continue;
    }
    if (c === "'") {
      // E'…' strings allow backslash escapes
      const prev = i > 0 ? raw[i - 1] : '';
      const escapes = (prev === 'E' || prev === 'e') && !/[A-Za-z0-9_]/.test(i > 1 ? raw[i - 2] : '');
      exec.push(c);
      scan.push(' ');
      i++;
      let closed = false;
      while (i < n) {
        const ch = raw[i];
        if (escapes && ch === '\\' && i + 1 < n) {
          exec.push(ch, raw[i + 1]);
          scan.push(' ', ' ');
          i += 2;
          continue;
        }
        if (ch === "'") {
          if (raw[i + 1] === "'") {
            exec.push("'", "'");
            scan.push(' ', ' ');
            i += 2;
            continue;
          }
          exec.push(ch);
          scan.push(' ');
          i++;
          closed = true;
          break;
        }
        exec.push(ch);
        scan.push(' ');
        i++;
      }
      if (!closed) throw new ApiError(400, 'SQL_SYNTAX', 'Unterminated string literal', 'query');
      continue;
    }
    if (c === '"') {
      exec.push(c);
      scan.push(' ');
      i++;
      let closed = false;
      while (i < n) {
        const ch = raw[i];
        if (ch === '"') {
          if (raw[i + 1] === '"') {
            exec.push('"', '"');
            scan.push('"', '"');
            i += 2;
            continue;
          }
          exec.push(ch);
          scan.push(' ');
          i++;
          closed = true;
          break;
        }
        exec.push(ch);
        // keep the identifier text (lower-cased like an unquoted one) for the keyword check
        scan.push(ch.toLowerCase());
        i++;
      }
      if (!closed) throw new ApiError(400, 'SQL_SYNTAX', 'Unterminated quoted identifier', 'query');
      continue;
    }
    exec.push(c);
    scan.push(c);
    i++;
  }

  let execText = exec.join('');
  let scanText = scan.join('');
  // A trailing `;` (and whitespace) is fine; any other `;` = several statements.
  const trailing = /;\s*$/.exec(scanText);
  if (trailing) {
    execText = execText.slice(0, trailing.index);
    scanText = scanText.slice(0, trailing.index);
  }
  if (!scanText.trim()) throw new ApiError(400, 'SQL_EMPTY', 'Enter a SELECT query', 'query');
  if (scanText.includes(';')) throw new ApiError(400, 'SQL_MULTI_STATEMENT', 'Only one statement per run (remove the extra ";")', 'query');
  if (scanText.includes('$')) throw new ApiError(400, 'SQL_NOT_ALLOWED', 'Dollar quoting and $n parameters are not available in the console', 'query');
  if (/\bu&/i.test(scanText)) {
    throw new ApiError(400, 'SQL_NOT_ALLOWED', 'Unicode escape identifiers (U&"…") are not available in the console', 'query');
  }
  if (!/^\s*(select|with)\b/i.test(scanText)) {
    throw new ApiError(400, 'SQL_NOT_SELECT', 'Only SELECT queries are allowed (the query must start with SELECT or WITH)', 'query');
  }
  for (const [re, message] of FORBIDDEN) {
    const m = re.exec(scanText);
    if (m) throw new ApiError(400, 'SQL_NOT_ALLOWED', `${message} («${m[0]}»)`, 'query');
  }
  return execText.trim();
}

/** The signature sql_lab.current_tenant() expects in app.tenant_sig. */
export function tenantSignature(secret: string, tenantId: string): string {
  return createHash('sha256').update(`${secret}:${tenantId}:${secret}`, 'utf8').digest('hex');
}

export interface SqlColumn {
  name: string;
  type: string;
}
export interface SqlResult {
  columns: SqlColumn[];
  rows: unknown[][];
  rowCount: number;
  truncated: boolean;
  ms: number;
}

const TYPE_NAMES: Record<number, string> = {
  16: 'boolean', 20: 'bigint', 21: 'smallint', 23: 'integer', 25: 'text', 700: 'real', 701: 'double', 1043: 'varchar',
  1082: 'date', 1114: 'timestamp', 1184: 'timestamptz', 1700: 'numeric', 114: 'json', 3802: 'jsonb', 2950: 'uuid', 1186: 'interval',
};

const raw = (v: string) => v;
/** Values as JSON-friendly primitives: numbers stay numbers, money / dates stay exact strings (no TZ shifts). */
const TYPES = {
  getTypeParser: (oid: number) => {
    switch (oid) {
      case 16:
        return (v: string) => v === 't';
      case 21:
      case 23:
      case 700:
      case 701:
        return (v: string) => Number(v);
      case 20:
        return (v: string) => {
          const num = Number(v);
          return Number.isSafeInteger(num) ? num : v;
        };
      default:
        return raw;
    }
  },
} as unknown as pg.CustomTypesConfig;

function cell(v: unknown): unknown {
  if (typeof v === 'string' && v.length > CELL_MAX) return `${v.slice(0, CELL_MAX)}…`;
  return v;
}

export interface SqlTableDoc {
  table: string;
  columns: SqlColumn[];
}

export class SqlConsole {
  private pool: pg.Pool;
  private secret: string | null = null;
  private checked: Promise<void> | null = null;

  constructor(
    url: string,
    private readonly prisma: PrismaClient,
    private readonly opts: { timeoutMs: number; rowLimit: number },
  ) {
    this.pool = new pg.Pool({ connectionString: url, max: 4, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000, application_name: 'futuremart-sql-console' });
    // An idle client can error out (server restart): never crash the API because of the console.
    this.pool.on('error', () => undefined);
  }

  /** Secret of the signature (app role only; the console role has no access to sql_lab_private). */
  private async tenantSecret(): Promise<string> {
    if (this.secret) return this.secret;
    const rows = await this.prisma.$queryRaw<Array<{ value: string }>>`SELECT value FROM sql_lab_private.secret WHERE id = 1`;
    if (!rows[0]?.value) throw new ApiError(503, 'SQL_DISABLED', 'SQL console is not set up on this stand (migration missing)');
    this.secret = rows[0].value;
    return this.secret;
  }

  /** Refuses to run when the console role could see more than the views (wrong LAB_SQL_DATABASE_URL). */
  private async assertReadOnlyRole(client: pg.PoolClient) {
    this.checked ??= (async () => {
      const r = await client.query<{ su: boolean; pub: boolean; priv: boolean }>(
        `SELECT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS su,
                has_table_privilege(current_user, 'public.users', 'SELECT') AS pub,
                has_schema_privilege(current_user, 'sql_lab_private', 'USAGE') AS priv`,
      );
      const row = r.rows[0];
      if (!row || row.su || row.pub || row.priv) {
        throw new ApiError(503, 'SQL_MISCONFIGURED', 'SQL console role is not read-only (check LAB_SQL_DATABASE_URL: it must be the futuremart_sql role)');
      }
    })();
    try {
      await this.checked;
    } catch (err) {
      this.checked = null;
      throw err;
    }
  }

  async run(tenantId: string, query: string): Promise<SqlResult> {
    const statement = validateSelect(query);
    const sig = tenantSignature(await this.tenantSecret(), tenantId);
    let client: pg.PoolClient;
    try {
      client = await this.pool.connect();
    } catch {
      throw new ApiError(503, 'SQL_UNAVAILABLE', 'SQL console database is unavailable');
    }
    let broken = false;
    try {
      await this.assertReadOnlyRole(client);
      await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await client.query(`SET LOCAL statement_timeout = ${Math.round(this.opts.timeoutMs)}`);
      await client.query('SET LOCAL lock_timeout = 1000');
      await client.query('SET LOCAL search_path = sql_lab');
      await client.query(`SELECT set_config('app.tenant_id', $1, true), set_config('app.tenant_sig', $2, true)`, [tenantId, sig]);
      const started = process.hrtime.bigint();
      const res = await client.query({
        text: `SELECT * FROM (\n${statement}\n) AS fm_query LIMIT ${this.opts.rowLimit + 1}`,
        rowMode: 'array',
        types: TYPES,
      });
      const ms = Number((process.hrtime.bigint() - started) / 1_000_000n);
      const all = res.rows as unknown[][];
      const truncated = all.length > this.opts.rowLimit;
      const rows = (truncated ? all.slice(0, this.opts.rowLimit) : all).map((r) => r.map(cell));
      return {
        columns: res.fields.map((f) => ({ name: f.name, type: TYPE_NAMES[f.dataTypeID] ?? 'other' })),
        rows,
        rowCount: rows.length,
        truncated,
        ms,
      };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      const e = err as { code?: string; message?: string; position?: string };
      if (!e.code) {
        broken = true;
        throw new ApiError(503, 'SQL_UNAVAILABLE', 'SQL console database is unavailable');
      }
      if (e.code === '57014') throw new ApiError(400, 'SQL_TIMEOUT', `The query ran longer than ${this.opts.timeoutMs / 1000} s and was cancelled`, 'query');
      if (e.code === '25006') throw new ApiError(400, 'SQL_READ_ONLY', 'The console is read-only', 'query');
      if (e.code === '42501') throw new ApiError(400, 'SQL_PERMISSION_DENIED', `${e.message} — only the tables listed on the page are available`, 'query');
      // Syntax / unknown column etc.: the Postgres message is the lesson material. Position is relative to the wrapper.
      throw new ApiError(400, 'SQL_ERROR', e.message ?? 'Query failed', 'query');
    } finally {
      try {
        await client.query('ROLLBACK');
      } catch {
        broken = true;
      }
      client.release(broken);
    }
  }

  /** Tables and columns visible in the console (read by the app role from the catalog, not by the student). */
  async schema(): Promise<SqlTableDoc[]> {
    const rows = await this.prisma.$queryRaw<Array<{ table_name: string; column_name: string; data_type: string }>>`
      SELECT table_name::text, column_name::text, data_type::text
      FROM information_schema.columns
      WHERE table_schema = 'sql_lab'
      ORDER BY table_name, ordinal_position`;
    const byTable = new Map<string, SqlColumn[]>();
    for (const r of rows) {
      const cols = byTable.get(r.table_name) ?? [];
      cols.push({ name: r.column_name, type: r.data_type.replace('timestamp without time zone', 'timestamp').replace('character varying', 'varchar') });
      byTable.set(r.table_name, cols);
    }
    return [...byTable.entries()].map(([table, columns]) => ({ table, columns }));
  }

  async close() {
    await this.pool.end();
  }
}
