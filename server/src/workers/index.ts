import { loadEnv } from '../config/env.js';
import { connectDatabase, disconnectDatabase } from '../config/database.js';
import { closeRedis } from '../config/redis.js';
import { getLogger } from '../config/logger.js';
import { closeQueueAdapter } from '../queues/index.js';
import { startWorkerRuntime } from './runtime.js';

async function main() {
  const env = loadEnv();
  const logger = getLogger();

  await connectDatabase(env.MONGODB_URI);
  const runtime = startWorkerRuntime(env.WORKER_ID);

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Worker shutting down gracefully');
    await runtime.stop();
    await closeQueueAdapter();
    await closeRedis();
    await disconnectDatabase();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('Worker failed to start:', err);
  process.exit(1);
});
