import { ServiceModel } from '../modules/services/service.model.js';
import { getQueueAdapter, QUEUE_NAMES } from '../queues/index.js';
import { getLogger } from '../config/logger.js';

export async function enqueueDueServiceChecks(): Promise<number> {
  const now = new Date();
  const dueServices = await ServiceModel.find({
    enabled: true,
    nextCheckAt: { $lte: now },
  })
    .select('_id organizationId intervalSeconds')
    .sort({ nextCheckAt: 1 })
    .limit(50)
    .lean();

  if (dueServices.length === 0) return 0;
  const queue = getQueueAdapter();
  let enqueued = 0;

  for (const svc of dueServices) {
    // Deterministic bucket jobId ensures duplicate schedulers or restarts don't double-enqueue
    const bucket = Math.floor(now.getTime() / Math.max(svc.intervalSeconds * 1000, 10_000));
    const jobId = `sched_${svc._id.toString()}_${bucket}`;

    // Advance nextCheckAt optimistically with jitter so concurrent scheduler ticks don't spam the same service
    const jitterMs = Math.round(svc.intervalSeconds * 1000 * (0.9 + Math.random() * 0.2));
    const claimed = await ServiceModel.updateOne(
      { _id: svc._id, nextCheckAt: { $lte: now } },
      { $set: { nextCheckAt: new Date(now.getTime() + jitterMs) } },
    );
    if (claimed.modifiedCount === 0) continue;

    await queue.enqueue(
      QUEUE_NAMES.HEALTH_CHECKS,
      'scheduled-check',
      {
        organizationId: svc.organizationId.toString(),
        serviceId: svc._id.toString(),
        triggeredBy: 'scheduler',
        jobId,
        requestedAt: now.toISOString(),
      },
      { jobId, attempts: 2, backoffMs: 2000 },
    );
    enqueued += 1;
  }

  if (enqueued > 0) {
    getLogger().debug({ enqueued }, 'Scheduled due health checks');
  }
  return enqueued;
}
