import type { Environment } from '@futureup/lab-bugs';

const DEV_SECRET = 'futuremart-dev-secret-change-me-0123456789';

export interface LabConfig {
  isProduction: boolean;
  port: number;
  host: string;
  jwtSecret: string;
  corsOrigins: string[];
  allowDevTenants: boolean;
  adminKey: string | null;
  envByHost: Map<string, Environment>;
  catalogPath: string | null;
  rateLimitMax: number;
  authRateLimitMax: number;
  /** POST /tenants/dev and POST /reset per minute (seeding is the most expensive operation). */
  seedRateLimitMax: number;
  trustProxy: string | boolean;
  logLevel: string;
  /** Write request logs to the DB (M15). Off only in a few unit tests. */
  requestLogs: boolean;
  /** HMAC-SHA256 secret shared with the LMS (server-to-server); null = LMS endpoints answer 503. */
  lmsSharedSecret: string | null;
  /** Max |now − ts| of a signed LMS request, seconds. */
  lmsMaxSkewSec: number;
  /** Lifetime of tenant tokens issued to the LMS (the student re-opens the stand from the LMS after it). */
  lmsTokenTtl: string;
  /** LMS calls per minute (all students come through the one LMS server IP). */
  lmsRateLimitMax: number;
  /**
   * SQL console (POST /api/lab/sql): connection URL of the read-only role `futuremart_sql`
   * (apps/lab-api/prisma/sql/sql-reader-role.sql). null = the console answers 503 SQL_DISABLED.
   */
  sqlDatabaseUrl: string | null;
  /** statement_timeout of a console query, ms (SRS lessons: 3 s). */
  sqlTimeoutMs: number;
  /** Max rows returned by a console query (more → truncated: true). */
  sqlRowLimit: number;
  /** Console queries per minute per sandbox. */
  sqlRateLimitMax: number;
  /** Max sandboxes reset by one POST /groups/reset (the LMS «Сбросить данные группы»). */
  groupResetMax: number;
  /** Max team sandboxes per LMS group. */
  teamsPerGroupMax: number;
}

function parseEnvByHost(raw: string | undefined): Map<string, Environment> {
  const map = new Map<string, Environment>();
  for (const pair of (raw ?? '').split(',')) {
    const [host, env] = pair.split('=').map((s) => s?.trim().toLowerCase());
    if (host && (env === 'stage' || env === 'prod')) map.set(host, env);
  }
  return map;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, overrides: Partial<LabConfig> = {}): LabConfig {
  const isProduction = env.NODE_ENV === 'production';
  const jwtSecret = env.LAB_JWT_SECRET || (isProduction ? '' : DEV_SECRET);
  if (isProduction && (jwtSecret.length < 32 || jwtSecret === DEV_SECRET)) {
    throw new Error('LAB_JWT_SECRET must be set to a random string of at least 32 characters in production');
  }
  const lmsSharedSecret = env.LAB_LMS_SHARED_SECRET || null;
  if (lmsSharedSecret && lmsSharedSecret.length < 32) {
    throw new Error('LAB_LMS_SHARED_SECRET must be at least 32 characters (openssl rand -hex 32)');
  }
  const cfg: LabConfig = {
    isProduction,
    port: Number(env.LAB_PORT || 4100),
    host: env.LAB_HOST || '0.0.0.0',
    jwtSecret,
    corsOrigins: (env.LAB_CORS_ORIGINS || 'http://localhost:3100')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    allowDevTenants: !isProduction || env.LAB_ALLOW_DEV_TENANTS === 'true',
    adminKey: env.LAB_ADMIN_KEY || null,
    envByHost: parseEnvByHost(env.LAB_ENV_BY_HOST),
    catalogPath: env.LAB_BUGS_CATALOG || null,
    rateLimitMax: Number(env.LAB_RATE_LIMIT_MAX || 300),
    authRateLimitMax: Number(env.LAB_AUTH_RATE_LIMIT_MAX || 20),
    seedRateLimitMax: Number(env.LAB_SEED_RATE_LIMIT_MAX || 5),
    trustProxy: env.TRUST_PROXY ?? '127.0.0.1',
    logLevel: env.LOG_LEVEL || 'info',
    requestLogs: true,
    lmsSharedSecret,
    lmsMaxSkewSec: Number(env.LAB_LMS_MAX_SKEW_SEC || 120),
    lmsTokenTtl: env.LAB_LMS_TOKEN_TTL || '12h',
    lmsRateLimitMax: Number(env.LAB_LMS_RATE_LIMIT_MAX || 600),
    sqlDatabaseUrl: env.LAB_SQL_DATABASE_URL || null,
    sqlTimeoutMs: Math.min(Math.max(Number(env.LAB_SQL_TIMEOUT_MS || 3000), 100), 30_000),
    sqlRowLimit: Math.min(Math.max(Number(env.LAB_SQL_ROW_LIMIT || 500), 1), 5000),
    sqlRateLimitMax: Number(env.LAB_SQL_RATE_LIMIT_MAX || 30),
    groupResetMax: Number(env.LAB_GROUP_RESET_MAX || 100),
    teamsPerGroupMax: Number(env.LAB_TEAMS_PER_GROUP_MAX || 20),
  };
  return { ...cfg, ...overrides };
}
