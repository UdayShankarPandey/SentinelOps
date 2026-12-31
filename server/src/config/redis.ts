import { Redis } from 'ioredis';
import { getEnv } from './env.js';
import { getLogger } from './logger.js';

let sharedClient: Redis | null = null;

export function createRedisConnection(url?: string): Redis {
  const targetUrl = url ?? getEnv().REDIS_URL;
  if (!targetUrl) {
    throw new Error('REDIS_URL is required to create a Redis connection.');
  }
  const logger = getLogger();
  const client = new Redis(targetUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    lazyConnect: false,
    retryStrategy(times) {
      if (times > 10) return null;
      return Math.min(times * 250, 3000);
    },
  });
  client.on('error', (err) => {
    logger.error({ err: err.message }, 'Redis client error');
  });
  return client;
}

export function getSharedRedis(): Redis | null {
  const env = getEnv();
  if (env.QUEUE_DRIVER !== 'bullmq' || !env.REDIS_URL) {
    return null;
  }
  if (!sharedClient) {
    sharedClient = createRedisConnection(env.REDIS_URL);
  }
  return sharedClient;
}

export async function pingRedis(): Promise<{
  ok: boolean;
  driver: string;
  latencyMs?: number;
  error?: string;
}> {
  const env = getEnv();
  if (env.QUEUE_DRIVER === 'memory') {
    return { ok: true, driver: 'memory-dev-queue' };
  }
  const client = getSharedRedis();
  if (!client) {
    return { ok: false, driver: 'bullmq', error: 'Redis client unavailable' };
  }
  const started = Date.now();
  try {
    const pong = await client.ping();
    return { ok: pong === 'PONG', driver: 'redis', latencyMs: Date.now() - started };
  } catch (err) {
    return {
      ok: false,
      driver: 'redis',
      error: err instanceof Error ? err.message : 'Redis ping failed',
    };
  }
}

export async function closeRedis(): Promise<void> {
  if (sharedClient) {
    const client = sharedClient;
    sharedClient = null;
    try {
      await client.quit();
    } catch {
      client.disconnect();
    }
  }
}
