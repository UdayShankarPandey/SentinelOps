import mongoose from 'mongoose';
import { MetricSampleModel } from '../modules/metrics/metricSample.model.js';
import { MetricRollupModel } from '../modules/metrics/metricRollup.model.js';
import { HealthCheckModel } from '../modules/services/healthCheck.model.js';
import { OrganizationModel } from '../modules/organizations/organization.model.js';
import { getLogger } from '../config/logger.js';
import type { AggregationJobData } from '../queues/index.js';

function percentile95(sortedValues: number[]): number {
  if (sortedValues.length === 0) return 0;
  const idx = Math.min(sortedValues.length - 1, Math.floor(sortedValues.length * 0.95));
  return sortedValues[idx];
}

export async function processAggregationJob(data: AggregationJobData): Promise<void> {
  const logger = getLogger();
  const orgQuery = data.organizationId
    ? { _id: new mongoose.Types.ObjectId(data.organizationId) }
    : {};
  const orgs = await OrganizationModel.find(orgQuery).select('_id settings').lean();

  const rollupSince = new Date(Date.now() - 2 * 60 * 60 * 1000);

  for (const org of orgs) {
    // 1. Roll up recent samples into 5m buckets (idempotent upsert)
    const samples = await MetricSampleModel.find({
      organizationId: org._id,
      timestamp: { $gte: rollupSince },
    })
      .select('serviceId metricName value timestamp source')
      .limit(5000)
      .lean();

    const buckets = new Map<
      string,
      {
        serviceId: mongoose.Types.ObjectId;
        metricName: string;
        source: 'live' | 'ingested' | 'simulated';
        bucketStart: Date;
        values: number[];
      }
    >();

    for (const s of samples) {
      const bucketMs = Math.floor(s.timestamp.getTime() / (5 * 60_000)) * (5 * 60_000);
      const key = `${s.serviceId.toString()}|${s.metricName}|${s.source}|${bucketMs}`;
      const existing = buckets.get(key);
      if (existing) {
        existing.values.push(s.value);
      } else {
        buckets.set(key, {
          serviceId: s.serviceId,
          metricName: s.metricName,
          source: s.source,
          bucketStart: new Date(bucketMs),
          values: [s.value],
        });
      }
    }

    for (const b of buckets.values()) {
      const sorted = [...b.values].sort((x, y) => x - y);
      const sum = sorted.reduce((acc, v) => acc + v, 0);
      await MetricRollupModel.updateOne(
        {
          organizationId: org._id,
          serviceId: b.serviceId,
          metricName: b.metricName,
          granularity: '5m',
          bucketStart: b.bucketStart,
          source: b.source,
        },
        {
          $set: {
            count: sorted.length,
            sum,
            min: sorted[0],
            max: sorted[sorted.length - 1],
            avg: Number((sum / sorted.length).toFixed(4)),
            p95: Number(percentile95(sorted).toFixed(4)),
          },
        },
        { upsert: true },
      );
    }

    // 2. Enforce org retention policy in addition to MongoDB TTL indexes
    if (data.runRetention) {
      const checkCutoff = new Date(
        Date.now() - (org.settings?.retentionDaysHealthChecks ?? 30) * 24 * 60 * 60 * 1000,
      );
      const metricCutoff = new Date(
        Date.now() - (org.settings?.retentionDaysMetrics ?? 30) * 24 * 60 * 60 * 1000,
      );
      const [checksDeleted, metricsDeleted] = await Promise.all([
        HealthCheckModel.deleteMany({ organizationId: org._id, checkedAt: { $lt: checkCutoff } }),
        MetricSampleModel.deleteMany({ organizationId: org._id, timestamp: { $lt: metricCutoff } }),
      ]);
      if (checksDeleted.deletedCount || metricsDeleted.deletedCount) {
        logger.info(
          {
            orgId: org._id.toString(),
            checksDeleted: checksDeleted.deletedCount,
            metricsDeleted: metricsDeleted.deletedCount,
          },
          'Retention cleanup completed',
        );
      }
    }
  }
}
