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
  };
  return { ...cfg, ...overrides };
}
