import mongoose from 'mongoose';
import { ServiceModel } from '../modules/services/service.model.js';
import { HealthCheckModel } from '../modules/services/healthCheck.model.js';
import { OrganizationModel } from '../modules/organizations/organization.model.js';
import { MetricSampleModel } from '../modules/metrics/metricSample.model.js';
import { getEnv } from '../config/env.js';
import { performSafeHttpCheck } from '../shared/ssrf.js';
import { METRIC_UNIT_MAP, type HealthCheckStatus, type ServiceStatus } from '../shared/constants.js';
import { emitOrgEvent } from '../sockets/index.js';
import { getQueueAdapter, QUEUE_NAMES, type HealthCheckJobData } from '../queues/index.js';

// Simple per-host concurrency / rate guard inside the worker process
const hostLastRunMs = new Map<string, number>();
const MIN_HOST_GAP_MS = 1000;

export async function processHealthCheckJob(data: HealthCheckJobData): Promise<void> {
  const env = getEnv();
  const orgObjId = new mongoose.Types.ObjectId(data.organizationId);
  const svcObjId = new mongoose.Types.ObjectId(data.serviceId);

  // Idempotency: if this jobId was already persisted, do nothing!
  const alreadyPersisted = await HealthCheckModel.exists({
    organizationId: orgObjId,
    jobId: data.jobId,
  });
  if (alreadyPersisted) return;

  const svc = await ServiceModel.findOne({ _id: svcObjId, organizationId: orgObjId });
  if (!svc) return;
  if (!svc.enabled && data.triggeredBy === 'scheduler') return;

  const org = await OrganizationModel.findById(orgObjId).select('settings').lean();
  const retentionCheckDays = org?.settings?.retentionDaysHealthChecks ?? 30;
  const retentionMetricDays = org?.settings?.retentionDaysMetrics ?? 30;

  let checkStatus: HealthCheckStatus = 'down';
  let latencyMs = 0;
  let statusCode: number | null = null;
  let errorCode: string | null = null;
  let errorMessage: string | null = null;
  let responseSizeBytes = 0;
  const checkedAt = new Date();
  const source: 'live' | 'simulated' = svc.isSimulated ? 'simulated' : 'live';

  if (svc.isSimulated) {
    // Deterministic simulated probe for clearly labelled demo services — never claims real network I/O
    const seed = (checkedAt.getUTCMinutes() * 7 + svc.serviceKey.length * 13) % 20;
    const isDegraded = seed === 17;
    latencyMs = isDegraded ? 920 + seed * 15 : 85 + (seed % 7) * 18;
    statusCode = 200;
    checkStatus = isDegraded ? 'degraded' : 'up';
    responseSizeBytes = 256;
  } else {
    // Per-host spacing guard
    try {
      const hostname = new URL(svc.url).hostname;
      const last = hostLastRunMs.get(hostname) ?? 0;
      const gap = Date.now() - last;
      if (gap < MIN_HOST_GAP_MS) {
        await new Promise((r) => setTimeout(r, MIN_HOST_GAP_MS - gap));
      }
      hostLastRunMs.set(hostname, Date.now());
    } catch {
      // Malformed URL handled by performSafeHttpCheck
    }

    const result = await performSafeHttpCheck({
      url: svc.url,
      timeoutMs: svc.timeoutMs,
      maxBytes: env.HEALTH_CHECK_MAX_BYTES,
      maxRedirects: env.HEALTH_CHECK_MAX_REDIRECTS,
      allowPrivateNetworks: env.ALLOW_PRIVATE_NETWORK_CHECKS,
    });

    latencyMs = result.latencyMs;
    statusCode = result.statusCode;
    responseSizeBytes = result.responseSizeBytes;

    if (!result.ok) {
      checkStatus = 'down';
      errorCode = result.errorCode ?? 'NETWORK_ERROR';
      errorMessage = result.errorMessage;
    } else if (
      statusCode === null ||
      statusCode < svc.expectedStatusMin ||
      statusCode > svc.expectedStatusMax
    ) {
      checkStatus = 'down';
      errorCode = 'HTTP_STATUS_MISMATCH';
      errorMessage = `Received HTTP ${statusCode}, expected ${svc.expectedStatusMin}-${svc.expectedStatusMax}`;
    } else if (latencyMs > svc.timeoutMs * 0.8) {
      checkStatus = 'degraded';
    } else {
      checkStatus = 'up';
    }
  }

  // Persist check result (idempotent via unique sparse index on organizationId + jobId)
  try {
    await HealthCheckModel.create({
      organizationId: orgObjId,
      serviceId: svc._id,
      checkedAt,
      status: checkStatus,
      latencyMs,
      statusCode,
      errorCode,
      errorMessage,
      responseSizeBytes,
      source,
      jobId: data.jobId,
      expiresAt: new Date(checkedAt.getTime() + retentionCheckDays * 24 * 60 * 60 * 1000),
    });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) {
      return; // Already recorded by a retried/duplicate worker delivery
    }
    throw err;
  }

  // Consecutive failure / recovery flapping protection
  let nextStatus: ServiceStatus = svc.currentStatus;
  if (checkStatus === 'down') {
    svc.consecutiveFailures += 1;
    svc.consecutiveSuccesses = 0;
    if (svc.consecutiveFailures >= svc.failureThreshold) {
      nextStatus = 'down';
    } else {
      nextStatus = svc.currentStatus === 'unknown' ? 'degraded' : 'degraded';
    }
  } else if (checkStatus === 'degraded') {
    svc.consecutiveSuccesses = Math.max(0, svc.consecutiveSuccesses);
    svc.consecutiveFailures = 0;
    nextStatus = 'degraded';
  } else {
    svc.consecutiveSuccesses += 1;
    svc.consecutiveFailures = 0;
    if (
      svc.currentStatus === 'unknown' ||
      svc.currentStatus === 'healthy' ||
      svc.consecutiveSuccesses >= svc.recoveryThreshold
    ) {
      nextStatus = 'healthy';
    }
  }

  // Schedule next check with slight jitter (±10%) to avoid synchronized bursts
  const jitterFactor = 0.9 + Math.random() * 0.2;
  svc.currentStatus = svc.enabled ? nextStatus : 'paused';
  svc.lastCheckedAt = checkedAt;
  svc.lastLatencyMs = latencyMs;
  svc.lastStatusCode = statusCode;
  svc.lastErrorCode = errorCode;
  svc.nextCheckAt = new Date(checkedAt.getTime() + svc.intervalSeconds * 1000 * jitterFactor);
  await svc.save();

  // Record derived worker metrics into metricSamples
  const metricExpiresAt = new Date(checkedAt.getTime() + retentionMetricDays * 24 * 60 * 60 * 1000);
  const derivedSamples: Array<{
    organizationId: mongoose.Types.ObjectId;
    serviceId: mongoose.Types.ObjectId;
    metricName: 'availability_check' | 'http_latency_ms' | 'http_status_code' | 'error_rate';
    value: number;
    unit: string;
    timestamp: Date;
    source: 'live' | 'simulated';
    labels: Record<string, string>;
    expiresAt: Date;
  }> = [
    {
      organizationId: orgObjId,
      serviceId: svc._id,
      metricName: 'availability_check',
      value: checkStatus === 'down' ? 0 : 1,
      unit: METRIC_UNIT_MAP.availability_check,
      timestamp: checkedAt,
      source,
      labels: {},
      expiresAt: metricExpiresAt,
    },
    {
      organizationId: orgObjId,
      serviceId: svc._id,
      metricName: 'http_latency_ms',
      value: latencyMs,
      unit: METRIC_UNIT_MAP.http_latency_ms,
      timestamp: checkedAt,
      source,
      labels: {},
      expiresAt: metricExpiresAt,
    },
  ];
  if (statusCode !== null) {
    derivedSamples.push({
      organizationId: orgObjId,
      serviceId: svc._id,
      metricName: 'http_status_code',
      value: statusCode,
      unit: METRIC_UNIT_MAP.http_status_code,
      timestamp: checkedAt,
      source,
      labels: {},
      expiresAt: metricExpiresAt,
    });
  }

  // Rolling 15m error rate derived from recorded health checks (defined denominator & window!)
  const recentWindowChecks = await HealthCheckModel.find({
    organizationId: orgObjId,
    serviceId: svc._id,
    checkedAt: { $gte: new Date(checkedAt.getTime() - 15 * 60_000) },
  })
    .select('status')
    .limit(60)
    .lean();
  if (recentWindowChecks.length > 0) {
    const failed = recentWindowChecks.filter((c) => c.status === 'down').length;
    derivedSamples.push({
      organizationId: orgObjId,
      serviceId: svc._id,
      metricName: 'error_rate',
      value: Number((failed / recentWindowChecks.length).toFixed(4)),
      unit: METRIC_UNIT_MAP.error_rate,
      timestamp: checkedAt,
      source,
      labels: { window: '15m', denominator: String(recentWindowChecks.length) },
      expiresAt: metricExpiresAt,
    });
  }

  await MetricSampleModel.insertMany(derivedSamples);

  emitOrgEvent(data.organizationId, 'service:status', {
    serviceId: svc._id.toString(),
    status: svc.currentStatus,
    checkedAt: checkedAt.toISOString(),
    latencyMs,
    statusCode,
    errorCode,
    source,
  });

  emitOrgEvent(data.organizationId, 'metric:update', {
    serviceId: svc._id.toString(),
    metricName: 'http_latency_ms',
    value: latencyMs,
    unit: 'ms',
    timestamp: checkedAt.toISOString(),
    source,
  });

  // Trigger idempotent alert evaluation for this service/window
  const windowBucket = Math.floor(checkedAt.getTime() / 30_000);
  await getQueueAdapter().enqueue(
    QUEUE_NAMES.ALERT_EVALUATION,
    'evaluate-check',
    {
      organizationId: data.organizationId,
      serviceId: svc._id.toString(),
      source,
      windowKey: `chk_${data.jobId}_${windowBucket}`,
    },
    { jobId: `eval_${data.jobId}` },
  );
}
