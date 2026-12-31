import { Router } from 'express';
import { pingDatabase } from '../../config/database.js';
import { pingRedis } from '../../config/redis.js';
import { getEnv } from '../../config/env.js';
import { getQueueAdapter } from '../../queues/index.js';
import { getSocketStats } from '../../sockets/index.js';
import { getApiMetricsSnapshot } from '../../middleware/requestId.js';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant } from '../../middleware/tenant.js';
import { requireOrgAdmin } from '../../middleware/authorize.js';
import { sendSuccess } from '../../shared/responses.js';
import { WorkerHeartbeatModel } from './workerHeartbeat.model.js';
import { NotificationModel } from '../notifications/notification.model.js';

export const healthRouter = Router();

/**
 * Liveness probe: confirms the API process event loop is alive.
 * Deliberately does NOT call external dependencies to prevent cascading restarts.
 */
healthRouter.get('/live', (_req, res) => {
  res.status(200).json({
    status: 'ok',
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

/**
 * Readiness probe: checks MongoDB, Redis/queue driver, and reports worker heartbeat freshness
 * without crashing or triggering runaway retries during partial outages.
 */
healthRouter.get('/ready', async (_req, res) => {
  const env = getEnv();
  const [db, redis] = await Promise.all([pingDatabase(), pingRedis()]);

  let workers: Array<{
    id: string;
    lastHeartbeatAt: string;
    ageSeconds: number;
    stale: boolean;
    queueDriver: string;
  }> = [];

  if (db.ok) {
    try {
      const docs = await WorkerHeartbeatModel.find().lean();
      workers = docs.map((w) => {
        const ageSeconds = Math.round((Date.now() - w.lastHeartbeatAt.getTime()) / 1000);
        return {
          id: w._id,
          lastHeartbeatAt: w.lastHeartbeatAt.toISOString(),
          ageSeconds,
          stale: ageSeconds > 90,
          queueDriver: w.queueDriver,
        };
      });
    } catch {
      workers = [];
    }
  }

  const ready = db.ok && redis.ok;
  res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'degraded',
    environment: env.NODE_ENV,
    queueDriver: env.QUEUE_DRIVER,
    dependencies: {
      mongodb: db,
      queue: redis,
    },
    workers,
    timestamp: new Date().toISOString(),
  });
});

export const systemMetricsRouter = Router();
systemMetricsRouter.use(authenticate, resolveTenant('header'), requireOrgAdmin);

systemMetricsRouter.get('/', async (req, res, next) => {
  try {
    const [db, redis, queueStats, workers, notificationFailures] = await Promise.all([
      pingDatabase(),
      pingRedis(),
      getQueueAdapter().getStats().catch(() => []),
      WorkerHeartbeatModel.find().sort({ lastHeartbeatAt: -1 }).lean(),
      NotificationModel.countDocuments({ deliveryStatus: 'failed' }),
    ]);

    sendSuccess(req, res, {
      api: getApiMetricsSnapshot(),
      dependencies: { mongodb: db, queue: redis },
      queues: queueStats,
      sockets: getSocketStats(),
      notificationDeliveryFailures: notificationFailures,
      workers: workers.map((w) => ({
        id: w._id,
        role: w.role,
        queueDriver: w.queueDriver,
        startedAt: w.startedAt.toISOString(),
        lastHeartbeatAt: w.lastHeartbeatAt.toISOString(),
        ageSeconds: Math.round((Date.now() - w.lastHeartbeatAt.getTime()) / 1000),
        activeJobs: w.activeJobs,
        processedCount: w.processedCount,
        failedCount: w.failedCount,
      })),
    });
  } catch (err) {
    next(err);
  }
});
