import crypto from 'node:crypto';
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

interface MemoryJob {
  id: string;
  queue: QueueName;
  name: string;
  data: unknown;
  attempts: number;
  maxAttempts: number;
  backoffMs: number;
  runAt: number;
}

interface QueueState {
  waiting: MemoryJob[];
  delayed: MemoryJob[];
  active: number;
  completed: number;
  failed: number;
  seenIds: Set<string>;
  concurrency: number;
  processor?: JobProcessor<unknown>;
  timers: Set<NodeJS.Timeout>;
}

/**
 * Explicit in-memory queue adapter used ONLY when QUEUE_DRIVER=memory (development/test).
 * Forbidden in NODE_ENV=production by env validation.
 * Supports deduplication by jobId, delayed execution, bounded concurrency, and exponential retries.
 */
export class MemoryQueueAdapter implements QueueAdapter {
  public readonly driver = 'memory' as const;
  private readonly states = new Map<QueueName, QueueState>();
  private closed = false;

  constructor() {
    for (const q of Object.values(QUEUE_NAMES)) {
      this.states.set(q, {
        waiting: [],
        delayed: [],
        active: 0,
        completed: 0,
        failed: 0,
        seenIds: new Set(),
        concurrency: 5,
        timers: new Set(),
      });
    }
  }

  private getState(queue: QueueName): QueueState {
    const s = this.states.get(queue);
    if (!s) throw new Error(`Unknown queue: ${queue}`);
    return s;
  }

  async enqueue<K extends QueueName>(
    queue: K,
    name: string,
    data: QueueJobPayloadMap[K],
    options: EnqueueOptions = {},
  ): Promise<{ jobId: string }> {
    const state = this.getState(queue);
    const jobId = options.jobId ?? `mem_${crypto.randomUUID()}`;

    // Deduplicate identical active/queued jobId
    if (options.jobId && state.seenIds.has(options.jobId)) {
      return { jobId: options.jobId };
    }
    if (options.jobId) {
      state.seenIds.add(options.jobId);
      if (state.seenIds.size > 5000) {
        const first = state.seenIds.values().next().value;
        if (first) state.seenIds.delete(first);
      }
    }

    const delayMs = options.delayMs ?? 0;
    const job: MemoryJob = {
      id: jobId,
      queue,
      name,
      data,
      attempts: 0,
      maxAttempts: options.attempts ?? 3,
      backoffMs: options.backoffMs ?? 500,
      runAt: Date.now() + delayMs,
    };

    if (delayMs > 0) {
      state.delayed.push(job);
      const timer = setTimeout(() => {
        state.timers.delete(timer);
        if (this.closed) return;
        state.delayed = state.delayed.filter((j) => j !== job);
        state.waiting.push(job);
        this.drain(queue);
      }, delayMs);
      timer.unref?.();
      state.timers.add(timer);
    } else {
      state.waiting.push(job);
      queueMicrotask(() => this.drain(queue));
    }

    return { jobId };
  }

  registerWorker<K extends QueueName>(
    queue: K,
    processor: JobProcessor<QueueJobPayloadMap[K]>,
    options: { concurrency: number },
  ): void {
    const state = this.getState(queue);
    state.processor = processor as JobProcessor<unknown>;
    state.concurrency = Math.max(1, options.concurrency);
    this.drain(queue);
  }

  private drain(queue: QueueName): void {
    if (this.closed) return;
    const state = this.getState(queue);
    if (!state.processor) return;

    while (state.active < state.concurrency && state.waiting.length > 0) {
      const job = state.waiting.shift()!;
      state.active += 1;
      void this.executeJob(state, job);
    }
  }

  private async executeJob(state: QueueState, job: MemoryJob): Promise<void> {
    job.attempts += 1;
    try {
      await state.processor!(job.data, { jobId: job.id, attempt: job.attempts });
      state.completed += 1;
    } catch (err) {
      getLogger().warn(
        {
          queue: job.queue,
          jobId: job.id,
          attempt: job.attempts,
          maxAttempts: job.maxAttempts,
          err: err instanceof Error ? err.message : 'Job failed',
        },
        'In-memory queue job failed',
      );
      if (job.attempts < job.maxAttempts && !this.closed) {
        const retryDelay = job.backoffMs * Math.pow(2, job.attempts - 1);
        state.delayed.push(job);
        const timer = setTimeout(() => {
          state.timers.delete(timer);
          if (this.closed) return;
          state.delayed = state.delayed.filter((j) => j !== job);
          state.waiting.push(job);
          this.drain(job.queue);
        }, retryDelay);
        timer.unref?.();
        state.timers.add(timer);
      } else {
        state.failed += 1;
      }
    } finally {
      state.active = Math.max(0, state.active - 1);
      if (!this.closed) {
        this.drain(job.queue);
      }
    }
  }

  async getStats(): Promise<QueueStats[]> {
    return Object.values(QUEUE_NAMES).map((name) => {
      const s = this.getState(name);
      return {
        name,
        driver: 'memory',
        waiting: s.waiting.length,
        active: s.active,
        completed: s.completed,
        failed: s.failed,
        delayed: s.delayed.length,
      };
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const s of this.states.values()) {
      for (const t of s.timers) clearTimeout(t);
      s.timers.clear();
      s.waiting.length = 0;
      s.delayed.length = 0;
    }
  }
}
