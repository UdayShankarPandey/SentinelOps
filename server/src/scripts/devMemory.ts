import http from 'node:http';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { resetEnvCache, parseEnv } from '../config/env.js';
import { connectDatabase, disconnectDatabase } from '../config/database.js';
import { closeQueueAdapter } from '../queues/index.js';
import { attachSocketServer, closeSocketServer } from '../sockets/index.js';
import { startWorkerRuntime } from '../workers/runtime.js';
import { createApp } from '../app.js';
import { runSeed } from './seed.js';

/**
 * Convenience local runner when MongoDB / Redis are not installed on the workstation.
 * Uses mongodb-memory-server + explicit QUEUE_DRIVER=memory (dev only — forbidden in production).
 */
async function main() {
  console.log('Starting local dev stack with mongodb-memory-server + memory queue driver...');
  const mongod = await MongoMemoryServer.create();
  const mongoUri = mongod.getUri('sentinelops');

  const env = parseEnv({
    ...process.env,
    NODE_ENV: 'development',
    PORT: process.env.PORT || '4000',
    MONGODB_URI: mongoUri,
    QUEUE_DRIVER: 'memory',
    ACCESS_TOKEN_SECRET:
      process.env.ACCESS_TOKEN_SECRET || 'dev-memory-access-secret-key-at-least-32-chars-long',
    REFRESH_TOKEN_SECRET:
      process.env.REFRESH_TOKEN_SECRET || 'dev-memory-refresh-secret-key-at-least-32-chars-long',
    CLIENT_ORIGIN: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
    APP_BASE_URL: process.env.APP_BASE_URL || 'http://localhost:4000',
    COOKIE_SECURE: 'false',
    BCRYPT_ROUNDS: '10',
    ALLOW_PRIVATE_NETWORK_CHECKS: process.env.ALLOW_PRIVATE_NETWORK_CHECKS || 'false',
    DEMO_MODE_BANNER: 'true',
    LOG_LEVEL: process.env.LOG_LEVEL || 'info',
  });
  resetEnvCache(env);

  await connectDatabase(mongoUri);
  const seedSummary = await runSeed({ bcryptRounds: 10 });
  console.log('Demo seed ready:', seedSummary.demoAccounts.map((a) => `${a.email} (${a.role})`).join(', '));
  console.log('Demo password: use SEED_DEMO_PASSWORD env var or default printed in README (local dev only).');

  const app = createApp();
  const httpServer = http.createServer(app);
  attachSocketServer(httpServer);
  const workerRuntime = startWorkerRuntime('dev-memory-worker');

  httpServer.listen(env.PORT, () => {
    console.log(`SentinelOps API + Socket.IO ready at http://localhost:${env.PORT}`);
    console.log(`OpenAPI docs ready at http://localhost:${env.PORT}/api/v1/docs`);
  });

  const shutdown = async () => {
    console.log('Shutting down dev:memory stack...');
    httpServer.close();
    await workerRuntime.stop();
    await closeSocketServer();
    await closeQueueAdapter();
    await disconnectDatabase();
    await mongod.stop();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error('dev:memory failed:', err);
  process.exit(1);
});
