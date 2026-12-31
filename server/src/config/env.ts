import dotenv from 'dotenv';
import { z } from 'zod';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load root .env if present (never override explicit process.env)
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config();

const booleanString = z
  .union([z.boolean(), z.string()])
  .transform((val) => {
    if (typeof val === 'boolean') return val;
    return val.toLowerCase() === 'true' || val === '1';
  });

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    APP_BASE_URL: z.string().url().default('http://localhost:4000'),
    CLIENT_ORIGIN: z.string().min(1).default('http://localhost:5173'),
    MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
    QUEUE_DRIVER: z.enum(['bullmq', 'memory']).default('bullmq'),
    REDIS_URL: z.string().optional(),
    ACCESS_TOKEN_SECRET: z.string().min(32, 'ACCESS_TOKEN_SECRET must be at least 32 characters'),
    REFRESH_TOKEN_SECRET: z.string().min(32, 'REFRESH_TOKEN_SECRET must be at least 32 characters'),
    JWT_ISSUER: z.string().min(1).default('sentinelops-api'),
    JWT_AUDIENCE: z.string().min(1).default('sentinelops-web'),
    ACCESS_TOKEN_TTL: z.string().min(2).default('15m'),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
    BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
    COOKIE_SECURE: booleanString.default(false),
    COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),
    CSRF_COOKIE_NAME: z.string().min(1).default('sops_csrf'),
    ALLOW_PRIVATE_NETWORK_CHECKS: booleanString.default(false),
    HEALTH_CHECK_MAX_BYTES: z.coerce.number().int().min(1024).max(10_485_760).default(1_048_576),
    HEALTH_CHECK_MAX_REDIRECTS: z.coerce.number().int().min(0).max(5).default(3),
    WORKER_ID: z.string().min(1).default('worker-1'),
    SCHEDULER_INTERVAL_MS: z.coerce.number().int().min(1000).max(300_000).default(10_000),
    HEALTH_CHECK_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(10),
    ALERT_EVAL_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(5),
    NOTIFICATION_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(5),
    RETENTION_INTERVAL_MS: z.coerce.number().int().min(60_000).default(3_600_000),
    WORKER_HEARTBEAT_INTERVAL_MS: z.coerce.number().int().min(1000).max(120_000).default(15_000),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60_000),
    RATE_LIMIT_MAX_API: z.coerce.number().int().min(10).default(300),
    RATE_LIMIT_MAX_AUTH: z.coerce.number().int().min(5).default(30),
    RATE_LIMIT_MAX_INGEST: z.coerce.number().int().min(10).default(120),
    EMAIL_PROVIDER_MODE: z.enum(['disabled', 'webhook', 'log']).default('disabled'),
    EMAIL_PROVIDER_FROM: z.string().default('alerts@sentinelops.local'),
    EMAIL_PROVIDER_WEBHOOK_URL: z.string().optional(),
    EMAIL_PROVIDER_API_KEY: z.string().optional(),
    DEMO_MODE_BANNER: booleanString.default(false),
    SEED_DEMO_PASSWORD: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production' && data.QUEUE_DRIVER === 'memory') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['QUEUE_DRIVER'],
        message: 'QUEUE_DRIVER=memory is forbidden in production; configure Redis and bullmq.',
      });
    }
    if (data.QUEUE_DRIVER === 'bullmq' && !data.REDIS_URL) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['REDIS_URL'],
        message: 'REDIS_URL is required when QUEUE_DRIVER=bullmq.',
      });
    }
    if (data.NODE_ENV === 'production' && !data.COOKIE_SECURE) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['COOKIE_SECURE'],
        message: 'COOKIE_SECURE should be true in production environments.',
      });
    }
    if (data.COOKIE_SAME_SITE === 'none' && !data.COOKIE_SECURE) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['COOKIE_SECURE'],
        message: 'COOKIE_SECURE must be true when COOKIE_SAME_SITE=none.',
      });
    }
    if (data.EMAIL_PROVIDER_MODE === 'webhook' && !data.EMAIL_PROVIDER_WEBHOOK_URL) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['EMAIL_PROVIDER_WEBHOOK_URL'],
        message: 'EMAIL_PROVIDER_WEBHOOK_URL is required when EMAIL_PROVIDER_MODE=webhook.',
      });
    }
  });

export type AppEnv = z.infer<typeof envSchema> & {
  CLIENT_ORIGINS: string[];
};

let cachedEnv: AppEnv | null = null;

export function parseEnv(raw: Record<string, string | undefined>): AppEnv {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  const origins = parsed.data.CLIENT_ORIGIN.split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean);
  return {
    ...parsed.data,
    CLIENT_ORIGINS: origins,
  };
}

export function loadEnv(): AppEnv {
  if (!cachedEnv) {
    cachedEnv = parseEnv(process.env);
  }
  return cachedEnv;
}

export function getEnv(): AppEnv {
  return loadEnv();
}

export function resetEnvCache(next?: AppEnv | null): void {
  cachedEnv = next ?? null;
}
