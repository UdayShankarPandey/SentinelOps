export const QUEUE_NAMES = {
  HEALTH_CHECKS: 'health-checks',
  ALERT_EVALUATION: 'alert-evaluation',
  NOTIFICATIONS: 'notifications',
  AGGREGATION: 'metric-aggregation',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export interface HealthCheckJobData {
  organizationId: string;
  serviceId: string;
  triggeredBy: 'scheduler' | 'manual';
  jobId: string;
  requestedAt: string;
}

export interface AlertEvaluationJobData {
  organizationId: string;
  serviceId: string;
  metricName?: string;
  source: 'live' | 'ingested' | 'simulated';
  windowKey: string;
}

export interface NotificationJobData {
  organizationId: string;
  userIds: string[];
  type:
    | 'alert_firing'
    | 'incident_created'
    | 'incident_assigned'
    | 'incident_updated'
    | 'incident_resolved'
    | 'role_changed'
    | 'system';
  severity: string;
  title: string;
  summary: string;
  resourceType?: string;
  resourceId?: string;
  incidentId?: string;
}

export interface AggregationJobData {
  organizationId?: string;
  runRetention: boolean;
  triggeredAt: string;
}

export interface QueueJobPayloadMap {
  [QUEUE_NAMES.HEALTH_CHECKS]: HealthCheckJobData;
  [QUEUE_NAMES.ALERT_EVALUATION]: AlertEvaluationJobData;
  [QUEUE_NAMES.NOTIFICATIONS]: NotificationJobData;
  [QUEUE_NAMES.AGGREGATION]: AggregationJobData;
}

export interface EnqueueOptions {
  jobId?: string;
  delayMs?: number;
  attempts?: number;
  backoffMs?: number;
}

export interface QueueStats {
  name: QueueName;
  driver: 'bullmq' | 'memory';
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
}

export type JobProcessor<T> = (data: T, meta: { jobId: string; attempt: number }) => Promise<void>;

export interface QueueAdapter {
  readonly driver: 'bullmq' | 'memory';
  enqueue<K extends QueueName>(
    queue: K,
    name: string,
    data: QueueJobPayloadMap[K],
    options?: EnqueueOptions,
  ): Promise<{ jobId: string }>;
  registerWorker<K extends QueueName>(
    queue: K,
    processor: JobProcessor<QueueJobPayloadMap[K]>,
    options: { concurrency: number },
  ): void;
  getStats(): Promise<QueueStats[]>;
  close(): Promise<void>;
}
