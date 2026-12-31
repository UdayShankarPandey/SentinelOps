import { Queue, Worker, type Job } from 'bullmq';
import { createRedisConnection } from '../config/redis.js';
import { getLogger } from '../config/logger.js';
import {
  QUEUE_NAMES,
  type EnqueueOptions,
  type JobProcessor,
  type QueueAdapter,
  type QueueJobPayloadMap,
  type QueueName,
  type QueueStats,
} from './types.js';

export class BullMqQueueAdapter implements QueueAdapter {
  public readonly driver = 'bullmq' as const;
  private readonly queues = new Map<QueueName, Queue>();
  private readonly workers: Worker[] = [];
  private readonly connection = createRedisConnection();

  private getQueue(name: QueueName): Queue {
    let q = this.queues.get(name);
    if (!q) {
      q = new Queue(name, {
        connection: this.connection,
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 2000 },
          removeOnComplete: { age: 3600, count: 500 },
          removeOnFail: { age: 24 * 3600, count: 1000 },
        },
      });
      this.queues.set(name, q);
    }
    return q;
  }

  async enqueue<K extends QueueName>(
    queue: K,
    name: string,
    data: QueueJobPayloadMap[K],
    options: EnqueueOptions = {},
  ): Promise<{ jobId: string }> {
    const q = this.getQueue(queue);
    const job = await q.add(name, data, {
      jobId: options.jobId,
      delay: options.delayMs,
      attempts: options.attempts ?? 3,
      backoff: { type: 'exponential', delay: options.backoffMs ?? 2000 },
    });
    return { jobId: String(job.id ?? options.jobId ?? 'unknown') };
  }

  registerWorker<K extends QueueName>(
    queue: K,
    processor: JobProcessor<QueueJobPayloadMap[K]>,
    options: { concurrency: number },
  ): void {
    const logger = getLogger();
    const workerConn = createRedisConnection();
    const worker = new Worker<QueueJobPayloadMap[K]>(
      queue,
      async (job: Job<QueueJobPayloadMap[K]>) => {
        await processor(job.data, {
          jobId: String(job.id ?? job.name),
          attempt: job.attemptsMade + 1,
        });
      },
      {
        connection: workerConn,
        concurrency: options.concurrency,
      },
    );

    worker.on('failed', (job, err) => {
      logger.error(
        {
          queue,
          jobId: job?.id,
          attemptsMade: job?.attemptsMade,
          err: err.message,
        },
        'BullMQ job failed',
      );
    });

    worker.on('error', (err) => {
      logger.error({ queue, err: err.message }, 'BullMQ worker error');
    });

    this.workers.push(worker);
  }

  async getStats(): Promise<QueueStats[]> {
    const results: QueueStats[] = [];
    for (const queueName of Object.values(QUEUE_NAMES)) {
      const q = this.getQueue(queueName);
      const counts = await q.getJobCounts(
        'waiting',
        'active',
        'completed',
        'failed',
        'delayed',
      );
      results.push({
        name: queueName,
        driver: 'bullmq',
        waiting: counts.waiting ?? 0,
        active: counts.active ?? 0,
        completed: counts.completed ?? 0,
        failed: counts.failed ?? 0,
        delayed: counts.delayed ?? 0,
      });
    }
    return results;
  }

  async close(): Promise<void> {
    await Promise.all(this.workers.map((w) => w.close()));
    this.workers.length = 0;
    await Promise.all([...this.queues.values()].map((q) => q.close()));
    this.queues.clear();
    try {
      await this.connection.quit();
    } catch {
      this.connection.disconnect();
    }
  }
}
