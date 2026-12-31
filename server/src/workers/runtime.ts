import { getEnv } from '../config/env.js';
import { getLogger } from '../config/logger.js';
import { getQueueAdapter, QUEUE_NAMES } from '../queues/index.js';
import { WorkerHeartbeatModel } from '../modules/health/workerHeartbeat.model.js';
import { processHealthCheckJob } from './healthCheckWorker.js';
import { processAlertEvalJob } from './alertEvalWorker.js';
import { processNotificationJob } from './notificationWorker.js';
import { processAggregationJob } from './aggregationWorker.js';
import { enqueueDueServiceChecks } from './scheduler.js';

export interface WorkerRuntimeHandle {
  stop: () => Promise<void>;
}

export function startWorkerRuntime(workerIdOverride?: string): WorkerRuntimeHandle {
  const env = getEnv();
  const logger = getLogger();
  const queue = getQueueAdapter();
  const workerId = workerIdOverride ?? env.WORKER_ID;
  const startedAt = new Date();

  let activeJobs = 0;
  let processedCount = 0;
  let failedCount = 0;
  let stopped = false;

  const wrap =
    <T>(fn: (data: T) => Promise<void>) =>
    async (data: T) => {
      activeJobs += 1;
      try {
        await fn(data);
        processedCount += 1;
      } catch (err) {
        failedCount += 1;
        throw err;
      } finally {
        activeJobs = Math.max(0, activeJobs - 1);
      }
    };

  queue.registerWorker(QUEUE_NAMES.HEALTH_CHECKS, wrap(processHealthCheckJob), {
    concurrency: env.HEALTH_CHECK_CONCURRENCY,
  });
  queue.registerWorker(QUEUE_NAMES.ALERT_EVALUATION, wrap(processAlertEvalJob), {
    concurrency: env.ALERT_EVAL_CONCURRENCY,
  });
  queue.registerWorker(QUEUE_NAMES.NOTIFICATIONS, wrap(processNotificationJob), {
    concurrency: env.NOTIFICATION_CONCURRENCY,
  });
  queue.registerWorker(QUEUE_NAMES.AGGREGATION, wrap(processAggregationJob), {
    concurrency: 1,
  });

  const writeHeartbeat = async () => {
    if (stopped) return;
    try {
      await WorkerHeartbeatModel.updateOne(
        { _id: workerId },
        {
          $set: {
            role: 'worker',
            queueDriver: queue.driver,
            startedAt,
            lastHeartbeatAt: new Date(),
            activeJobs,
            processedCount,
            failedCount,
          },
        },
        { upsert: true },
      );
    } catch (err) {
      logger.warn({ err: err instanceof Error ? err.message : 'heartbeat failed' }, 'Heartbeat write failed');
    }
  };

  void writeHeartbeat();
  const heartbeatTimer = setInterval(() => void writeHeartbeat(), env.WORKER_HEARTBEAT_INTERVAL_MS);
  heartbeatTimer.unref?.();

  const schedulerTimer = setInterval(() => {
    if (stopped) return;
    void enqueueDueServiceChecks().catch((err) => {
      logger.error({ err: err instanceof Error ? err.message : 'scheduler error' }, 'Scheduler tick failed');
    });
  }, env.SCHEDULER_INTERVAL_MS);
  schedulerTimer.unref?.();

  const aggregationTimer = setInterval(() => {
    if (stopped) return;
    void queue
      .enqueue(QUEUE_NAMES.AGGREGATION, 'periodic-rollup', {
        runRetention: true,
        triggeredAt: new Date().toISOString(),
      })
      .catch(() => undefined);
  }, env.RETENTION_INTERVAL_MS);
  aggregationTimer.unref?.();

  logger.info({ workerId, queueDriver: queue.driver }, 'Worker runtime started');

  return {
    stop: async () => {
      stopped = true;
      clearInterval(heartbeatTimer);
      clearInterval(schedulerTimer);
      clearInterval(aggregationTimer);
    },
  };
}
