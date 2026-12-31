import { getEnv } from '../config/env.js';
import { BullMqQueueAdapter } from './bullmqAdapter.js';
import { MemoryQueueAdapter } from './memoryAdapter.js';
import type { QueueAdapter } from './types.js';

let queueAdapterInstance: QueueAdapter | null = null;

export function getQueueAdapter(): QueueAdapter {
  if (!queueAdapterInstance) {
    const env = getEnv();
    queueAdapterInstance =
      env.QUEUE_DRIVER === 'bullmq' ? new BullMqQueueAdapter() : new MemoryQueueAdapter();
  }
  return queueAdapterInstance;
}

export function setQueueAdapter(adapter: QueueAdapter | null): void {
  queueAdapterInstance = adapter;
}

export async function closeQueueAdapter(): Promise<void> {
  if (queueAdapterInstance) {
    const current = queueAdapterInstance;
    queueAdapterInstance = null;
    await current.close();
  }
}

export * from './types.js';
export { MemoryQueueAdapter } from './memoryAdapter.js';
