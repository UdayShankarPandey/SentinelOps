import mongoose from 'mongoose';
import crypto from 'node:crypto';
import { ServiceModel, type ServiceDoc } from './service.model.js';
import { HealthCheckModel } from './healthCheck.model.js';
import { getEnv } from '../../config/env.js';
import { slugify } from '../../shared/crypto.js';
import { conflict, notFound, validationError } from '../../shared/errors.js';
import { buildCursorQuery, encodeCursor, paginateLimit } from '../../shared/pagination.js';
import { parseAndCheckUrlSyntax, SsrfBlockedError, validateOutboundUrl } from '../../shared/ssrf.js';
import { recordAuditLog } from '../audit/audit.service.js';
import { getQueueAdapter, QUEUE_NAMES } from '../../queues/index.js';
import type { ServiceEnvironment, ServiceStatus } from '../../shared/constants.js';

export function computeFreshness(svc: Pick<ServiceDoc, 'lastCheckedAt' | 'intervalSeconds' | 'enabled'>): 'fresh' | 'delayed' | 'stale' | 'paused' | 'never' {
  if (!svc.enabled) return 'paused';
  if (!svc.lastCheckedAt) return 'never';
  const ageSec = (Date.now() - new Date(svc.lastCheckedAt).getTime()) / 1000;
  if (ageSec <= svc.intervalSeconds * 2 + 30) return 'fresh';
  if (ageSec <= svc.intervalSeconds * 5 + 60) return 'delayed';
  return 'stale';
}

export function serializeService(svc: ServiceDoc) {
  return {
    id: svc._id.toString(),
    organizationId: svc.organizationId.toString(),
    serviceKey: svc.serviceKey,
    name: svc.name,
    description: svc.description,
    baseUrl: svc.baseUrl,
    healthPath: svc.healthPath,
    url: svc.url,
    environment: svc.environment,
    ownerTeam: svc.ownerTeam,
    intervalSeconds: svc.intervalSeconds,
    timeoutMs: svc.timeoutMs,
    expectedStatusMin: svc.expectedStatusMin,
    expectedStatusMax: svc.expectedStatusMax,
    enabled: svc.enabled,
    tags: svc.tags,
    currentStatus: svc.currentStatus,
    lastCheckedAt: svc.lastCheckedAt ? new Date(svc.lastCheckedAt).toISOString() : null,
    lastLatencyMs: svc.lastLatencyMs,
    lastStatusCode: svc.lastStatusCode,
    lastErrorCode: svc.lastErrorCode,
    consecutiveFailures: svc.consecutiveFailures,
    consecutiveSuccesses: svc.consecutiveSuccesses,
    failureThreshold: svc.failureThreshold,
    recoveryThreshold: svc.recoveryThreshold,
    sloTargetPercent: svc.sloTargetPercent,
    isSimulated: Boolean(svc.isSimulated),
    freshness: computeFreshness(svc),
    source: svc.isSimulated ? 'simulated' : 'live',
    createdAt: new Date(svc.createdAt).toISOString(),
    updatedAt: new Date(svc.updatedAt).toISOString(),
  };
}

function buildServiceUrl(baseUrl: string, healthPath: string): string {
  const normalizedBase = baseUrl.trim().replace(/\/+$/, '');
  const normalizedPath = healthPath.trim()
    ? healthPath.trim().startsWith('/')
      ? healthPath.trim()
      : `/${healthPath.trim()}`
    : '';
  return `${normalizedBase}${normalizedPath}`;
}

async function validateServiceUrl(url: string, isSimulated: boolean): Promise<void> {
  if (isSimulated) {
    // Still enforce HTTP/HTTPS and no embedded creds even for simulated demo endpoints
    try {
      parseAndCheckUrlSyntax(url);
    } catch (err) {
      throw validationError(err instanceof Error ? err.message : 'Invalid URL', [
        { field: 'baseUrl', message: err instanceof Error ? err.message : 'Invalid URL' },
      ]);
    }
    return;
  }

  const env = getEnv();
  try {
    await validateOutboundUrl(url, {
      allowPrivateNetworks: env.ALLOW_PRIVATE_NETWORK_CHECKS,
    });
  } catch (err) {
    if (err instanceof SsrfBlockedError) {
      throw validationError(`URL rejected by SSRF protection: ${err.message}`, [
        { field: 'baseUrl', message: err.message },
      ]);
    }
    // DNS failure during registration is allowed only as warning? Safer to validate syntax cleanly
    // while runtime check enforces DNS+SSRF every time. Still reject malformed URLs & private IPs!
    const code = (err as { code?: string }).code;
    if (code === 'DNS_ERROR') {
      // Allow registering unresolvable test domains only when checking syntax passes;
      // the health check worker will still run full SSRF+DNS validation on every probe.
      return;
    }
    throw validationError(err instanceof Error ? err.message : 'Invalid service URL', [
      { field: 'baseUrl', message: err instanceof Error ? err.message : 'Invalid service URL' },
    ]);
  }
}

export async function listServices(params: {
  organizationId: string;
  environment?: ServiceEnvironment;
  status?: ServiceStatus;
  search?: string;
  enabled?: boolean;
  isSimulated?: boolean;
}) {
  const filter: Record<string, unknown> = {
    organizationId: new mongoose.Types.ObjectId(params.organizationId),
  };
  if (params.environment) filter.environment = params.environment;
  if (params.status) filter.currentStatus = params.status;
  if (params.enabled !== undefined) filter.enabled = params.enabled;
  if (params.isSimulated !== undefined) filter.isSimulated = params.isSimulated;
  if (params.search?.trim()) {
    const escaped = params.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [
      { name: { $regex: escaped, $options: 'i' } },
      { serviceKey: { $regex: escaped, $options: 'i' } },
      { ownerTeam: { $regex: escaped, $options: 'i' } },
      { tags: { $regex: escaped, $options: 'i' } },
    ];
  }

  const docs = await ServiceModel.find(filter).sort({ name: 1 }).lean();
  return docs.map((d) => serializeService(d as ServiceDoc));
}

export async function getServiceById(organizationId: string, serviceId: string) {
  const doc = await ServiceModel.findOne({
    _id: new mongoose.Types.ObjectId(serviceId),
    organizationId: new mongoose.Types.ObjectId(organizationId),
  }).lean();
  if (!doc) throw notFound('Service');
  return serializeService(doc as ServiceDoc);
}

export async function createService(input: {
  organizationId: string;
  actorId: string;
  actorRole: string;
  requestId: string;
  ipAddress?: string | null;
  name: string;
  serviceKey?: string;
  description?: string;
  baseUrl: string;
  healthPath?: string;
  environment: ServiceEnvironment;
  ownerTeam?: string;
  intervalSeconds: number;
  timeoutMs: number;
  expectedStatusMin?: number;
  expectedStatusMax?: number;
  enabled?: boolean;
  tags?: string[];
  failureThreshold?: number;
  recoveryThreshold?: number;
  sloTargetPercent?: number;
  isSimulated?: boolean;
}) {
  const minStatus = input.expectedStatusMin ?? 200;
  const maxStatus = input.expectedStatusMax ?? 299;
  if (minStatus > maxStatus) {
    throw validationError('expectedStatusMin cannot exceed expectedStatusMax', [
      { field: 'expectedStatusMax', message: 'Must be greater than or equal to expectedStatusMin' },
    ]);
  }
  if (input.timeoutMs >= input.intervalSeconds * 1000) {
    throw validationError('timeoutMs must be shorter than intervalSeconds', [
      { field: 'timeoutMs', message: 'Timeout must be less than the check interval' },
    ]);
  }

  const healthPath = input.healthPath ?? '/health';
  const fullUrl = buildServiceUrl(input.baseUrl, healthPath);
  await validateServiceUrl(fullUrl, Boolean(input.isSimulated));

  const key = slugify(input.serviceKey || input.name);
  if (!key) {
    throw validationError('Invalid service key', [
      { field: 'serviceKey', message: 'Provide a valid alphanumeric key' },
    ]);
  }

  const orgObjId = new mongoose.Types.ObjectId(input.organizationId);
  const existing = await ServiceModel.findOne({ organizationId: orgObjId, serviceKey: key })
    .select('_id')
    .lean();
  if (existing) {
    throw conflict(`Service key "${key}" already exists in this organization`);
  }

  const svc = await ServiceModel.create({
    organizationId: orgObjId,
    serviceKey: key,
    name: input.name.trim(),
    description: input.description?.trim() ?? '',
    baseUrl: input.baseUrl.trim().replace(/\/+$/, ''),
    healthPath: healthPath.trim() || '/',
    url: fullUrl,
    environment: input.environment,
    ownerTeam: input.ownerTeam?.trim() || 'platform',
    intervalSeconds: input.intervalSeconds,
    timeoutMs: input.timeoutMs,
    expectedStatusMin: minStatus,
    expectedStatusMax: maxStatus,
    enabled: input.enabled ?? true,
    tags: (input.tags ?? []).map((t) => t.trim()).filter(Boolean).slice(0, 12),
    currentStatus: input.enabled === false ? 'paused' : 'unknown',
    failureThreshold: input.failureThreshold ?? 3,
    recoveryThreshold: input.recoveryThreshold ?? 2,
    sloTargetPercent: input.sloTargetPercent ?? 99.9,
    isSimulated: Boolean(input.isSimulated),
    nextCheckAt: new Date(),
    createdBy: new mongoose.Types.ObjectId(input.actorId),
  });

  await recordAuditLog({
    organizationId: input.organizationId,
    actorId: input.actorId,
    actorRole: input.actorRole,
    action: 'service.created',
    resourceType: 'service',
    resourceId: svc._id.toString(),
    metadata: { name: svc.name, serviceKey: svc.serviceKey, environment: svc.environment, url: svc.url },
    requestId: input.requestId,
    ipAddress: input.ipAddress ?? null,
  });

  return serializeService(svc);
}

export async function updateService(input: {
  organizationId: string;
  serviceId: string;
  actorId: string;
  actorRole: string;
  requestId: string;
  ipAddress?: string | null;
  patch: Partial<{
    name: string;
    description: string;
    baseUrl: string;
    healthPath: string;
    environment: ServiceEnvironment;
    ownerTeam: string;
    intervalSeconds: number;
    timeoutMs: number;
    expectedStatusMin: number;
    expectedStatusMax: number;
    enabled: boolean;
    tags: string[];
    failureThreshold: number;
    recoveryThreshold: number;
    sloTargetPercent: number;
  }>;
}) {
  const svc = await ServiceModel.findOne({
    _id: new mongoose.Types.ObjectId(input.serviceId),
    organizationId: new mongoose.Types.ObjectId(input.organizationId),
  });
  if (!svc) throw notFound('Service');

  const nextBase = input.patch.baseUrl ?? svc.baseUrl;
  const nextPath = input.patch.healthPath ?? svc.healthPath;
  const nextUrl = buildServiceUrl(nextBase, nextPath);

  if (input.patch.baseUrl !== undefined || input.patch.healthPath !== undefined) {
    await validateServiceUrl(nextUrl, Boolean(svc.isSimulated));
    svc.baseUrl = nextBase.trim().replace(/\/+$/, '');
    svc.healthPath = nextPath.trim() || '/';
    svc.url = nextUrl;
  }

  const nextInterval = input.patch.intervalSeconds ?? svc.intervalSeconds;
  const nextTimeout = input.patch.timeoutMs ?? svc.timeoutMs;
  if (nextTimeout >= nextInterval * 1000) {
    throw validationError('timeoutMs must be shorter than intervalSeconds', [
      { field: 'timeoutMs', message: 'Timeout must be less than the check interval' },
    ]);
  }

  const nextMin = input.patch.expectedStatusMin ?? svc.expectedStatusMin;
  const nextMax = input.patch.expectedStatusMax ?? svc.expectedStatusMax;
  if (nextMin > nextMax) {
    throw validationError('expectedStatusMin cannot exceed expectedStatusMax');
  }

  if (input.patch.name !== undefined) svc.name = input.patch.name.trim();
  if (input.patch.description !== undefined) svc.description = input.patch.description.trim();
  if (input.patch.environment !== undefined) svc.environment = input.patch.environment;
  if (input.patch.ownerTeam !== undefined) svc.ownerTeam = input.patch.ownerTeam.trim();
  if (input.patch.intervalSeconds !== undefined) svc.intervalSeconds = input.patch.intervalSeconds;
  if (input.patch.timeoutMs !== undefined) svc.timeoutMs = input.patch.timeoutMs;
  if (input.patch.expectedStatusMin !== undefined) svc.expectedStatusMin = input.patch.expectedStatusMin;
  if (input.patch.expectedStatusMax !== undefined) svc.expectedStatusMax = input.patch.expectedStatusMax;
  if (input.patch.tags !== undefined) {
    svc.tags = input.patch.tags.map((t) => t.trim()).filter(Boolean).slice(0, 12);
  }
  if (input.patch.failureThreshold !== undefined) svc.failureThreshold = input.patch.failureThreshold;
  if (input.patch.recoveryThreshold !== undefined) svc.recoveryThreshold = input.patch.recoveryThreshold;
  if (input.patch.sloTargetPercent !== undefined) svc.sloTargetPercent = input.patch.sloTargetPercent;
  if (input.patch.enabled !== undefined) {
    svc.enabled = input.patch.enabled;
    if (!svc.enabled) {
      svc.currentStatus = 'paused';
    } else if (svc.currentStatus === 'paused') {
      svc.currentStatus = 'unknown';
      svc.nextCheckAt = new Date();
    }
  }

  await svc.save();

  await recordAuditLog({
    organizationId: input.organizationId,
    actorId: input.actorId,
    actorRole: input.actorRole,
    action: 'service.updated',
    resourceType: 'service',
    resourceId: svc._id.toString(),
    metadata: { updatedFields: Object.keys(input.patch) },
    requestId: input.requestId,
    ipAddress: input.ipAddress ?? null,
  });

  return serializeService(svc);
}

export async function deleteService(input: {
  organizationId: string;
  serviceId: string;
  actorId: string;
  actorRole: string;
  requestId: string;
  ipAddress?: string | null;
}) {
  const deleted = await ServiceModel.findOneAndDelete({
    _id: new mongoose.Types.ObjectId(input.serviceId),
    organizationId: new mongoose.Types.ObjectId(input.organizationId),
  });
  if (!deleted) throw notFound('Service');

  await recordAuditLog({
    organizationId: input.organizationId,
    actorId: input.actorId,
    actorRole: input.actorRole,
    action: 'service.deleted',
    resourceType: 'service',
    resourceId: input.serviceId,
    metadata: { name: deleted.name, serviceKey: deleted.serviceKey },
    requestId: input.requestId,
    ipAddress: input.ipAddress ?? null,
  });
}

export async function queueImmediateCheck(input: {
  organizationId: string;
  serviceId: string;
  actorId: string;
  actorRole: string;
  requestId: string;
}) {
  const svc = await ServiceModel.findOne({
    _id: new mongoose.Types.ObjectId(input.serviceId),
    organizationId: new mongoose.Types.ObjectId(input.organizationId),
  })
    .select('_id organizationId name')
    .lean();
  if (!svc) throw notFound('Service');

  // Trusted organizationId ALWAYS derived from the persisted DB record
  const jobId = `manual_${svc._id.toString()}_${crypto.randomUUID().slice(0, 12)}`;
  const queue = getQueueAdapter();
  const enqueued = await queue.enqueue(
    QUEUE_NAMES.HEALTH_CHECKS,
    'check-now',
    {
      organizationId: svc.organizationId.toString(),
      serviceId: svc._id.toString(),
      triggeredBy: 'manual',
      jobId,
      requestedAt: new Date().toISOString(),
    },
    { jobId, attempts: 2, backoffMs: 1000 },
  );

  await recordAuditLog({
    organizationId: input.organizationId,
    actorId: input.actorId,
    actorRole: input.actorRole,
    action: 'service.check_queued',
    resourceType: 'service',
    resourceId: svc._id.toString(),
    metadata: { jobId: enqueued.jobId, serviceName: svc.name },
    requestId: input.requestId,
  });

  return { jobId: enqueued.jobId, serviceId: svc._id.toString(), status: 'queued' };
}

export async function listHealthChecks(params: {
  organizationId: string;
  serviceId: string;
  status?: 'up' | 'degraded' | 'down';
  source?: 'live' | 'simulated';
  from?: Date;
  to?: Date;
  cursor?: string;
  limit?: number;
}) {
  // Confirm service belongs to tenant
  const exists = await ServiceModel.exists({
    _id: new mongoose.Types.ObjectId(params.serviceId),
    organizationId: new mongoose.Types.ObjectId(params.organizationId),
  });
  if (!exists) throw notFound('Service');

  const limit = paginateLimit(params.limit, 25, 100);
  const filter: Record<string, unknown> = {
    organizationId: new mongoose.Types.ObjectId(params.organizationId),
    serviceId: new mongoose.Types.ObjectId(params.serviceId),
    ...buildCursorQuery('checkedAt', params.cursor, 'desc'),
  };
  if (params.status) filter.status = params.status;
  if (params.source) filter.source = params.source;
  if (params.from || params.to) {
    const range: Record<string, Date> = {};
    if (params.from) range.$gte = params.from;
    if (params.to) range.$lte = params.to;
    filter.checkedAt = range;
  }

  const docs = await HealthCheckModel.find(filter)
    .sort({ checkedAt: -1, _id: -1 })
    .limit(limit + 1)
    .lean();

  const hasMore = docs.length > limit;
  const page = hasMore ? docs.slice(0, limit) : docs;
  const nextCursor =
    hasMore && page.length > 0
      ? encodeCursor(page[page.length - 1].checkedAt, page[page.length - 1]._id)
      : null;

  return {
    items: page.map((c) => ({
      id: c._id.toString(),
      serviceId: c.serviceId.toString(),
      checkedAt: c.checkedAt.toISOString(),
      status: c.status,
      latencyMs: c.latencyMs,
      statusCode: c.statusCode,
      errorCode: c.errorCode,
      errorMessage: c.errorMessage,
      responseSizeBytes: c.responseSizeBytes,
      source: c.source,
    })),
    nextCursor,
    hasMore,
  };
}
