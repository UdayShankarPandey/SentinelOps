import http from 'node:http';
import { loadEnv } from './config/env.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { closeRedis } from './config/redis.js';
import { getLogger } from './config/logger.js';
import { closeQueueAdapter } from './queues/index.js';
import { attachSocketServer, closeSocketServer } from './sockets/index.js';
import { createApp } from './app.js';

async function main() {
  const env = loadEnv();
  const logger = getLogger();

  await connectDatabase(env.MONGODB_URI);
  const app = createApp();
  const httpServer = http.createServer(app);
  attachSocketServer(httpServer);

  httpServer.listen(env.PORT, () => {
    logger.info(
      {
        port: env.PORT,
        nodeEnv: env.NODE_ENV,
        queueDriver: env.QUEUE_DRIVER,
        docsUrl: `${env.APP_BASE_URL}/api/v1/docs`,
      },
      'SentinelOps API server listening',
    );
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'API server shutting down gracefully');
    httpServer.close();
    await closeSocketServer();
    await closeQueueAdapter();
    await closeRedis();
    await disconnectDatabase();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('API server failed to start:', err);
  process.exit(1);
});
