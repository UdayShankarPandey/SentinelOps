import rateLimit, { type RateLimitRequestHandler } from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { getEnv } from '../config/env.js';
import { getSharedRedis } from '../config/redis.js';

function createLimiter(prefix: string, max: number, windowMs: number): RateLimitRequestHandler {
  const redis = getSharedRedis();
  const isTest = getEnv().NODE_ENV === 'test';
  const store =
    redis && !isTest
      ? new RedisStore({
          sendCommand: (...args: string[]) =>
            redis.call(args[0], ...args.slice(1)) as Promise<never>,
          prefix: `sops:rl:${prefix}:`,
        })
      : undefined;

  return rateLimit({
    windowMs,
    max: isTest ? Math.max(max, 10_000) : max,
    standardHeaders: true,
    legacyHeaders: false,
    store,
    message: (req: { requestId?: string }) => ({
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many requests; please retry shortly.',
      },
      requestId: req.requestId ?? 'unknown',
    }),
  });
}

export function getRateLimiters() {
  const env = getEnv();
  return {
    api: createLimiter('api', env.RATE_LIMIT_MAX_API, env.RATE_LIMIT_WINDOW_MS),
    auth: createLimiter('auth', env.RATE_LIMIT_MAX_AUTH, env.RATE_LIMIT_WINDOW_MS),
    ingest: createLimiter('ingest', env.RATE_LIMIT_MAX_INGEST, env.RATE_LIMIT_WINDOW_MS),
  };
}
