import mongoose from 'mongoose';
import { MetricSampleModel } from './metricSample.model.js';
import { IngestionKeyModel } from './ingestionKey.model.js';
import { ServiceModel } from '../services/service.model.js';
import { OrganizationModel } from '../organizations/organization.model.js';
import {
  METRIC_CATALOGUE,
  METRIC_UNIT_MAP,
  type DataSource,
  type MetricName,
} from '../../shared/constants.js';
import { generateIngestionKey } from '../../shared/crypto.js';
import { notFound, validationError } from '../../shared/errors.js';
import { recordAuditLog } from '../audit/audit.service.js';
import { emitOrgEvent } from '../../sockets/index.js';
import { getQueueAdapter, QUEUE_NAMES } from '../../queues/index.js';

export function getMetricCatalogue() {
  return METRIC_CATALOGUE;
}

export async function recordMetricSample(input: {
  organizationId: string;
  serviceId: string;
  metricName: MetricName;
  value: number;
  unit?: string;
  timestamp: Date;
  source: DataSource;
  labels?: Record<string, string>;
  retentionDays?: number;
}) {
  const unit = input.unit ?? METRIC_UNIT_MAP[input.metricName];
  const retentionMs = (input.retentionDays ?? 30) * 24 * 60 * 60 * 1000;
  const expiresAt = new Date(input.timestamp.getTime() + retentionMs);

  const doc = await MetricSampleModel.create({
    organizationId: new mongoose.Types.ObjectId(input.organizationId),
    serviceId: new mongoose.Types.ObjectId(input.serviceId),
    metricName: input.metricName,
    value: input.value,
    unit,
    timestamp: input.timestamp,
    source: input.source,
    labels: input.labels ?? {},
    expiresAt,
  });

  emitOrgEvent(input.organizationId, 'metric:update', {
    serviceId: input.serviceId,
    metricName: input.metricName,
    value: input.value,
    unit,
    timestamp: input.timestamp.toISOString(),
    source: input.source,
  });

  return doc;
}

export interface IngestSampleInput {
  metricName: MetricName;
  value: number;
  unit?: string;
  timestamp: string;
  labels?: Record<string, string>;
}

export async function ingestMetrics(input: {
  organizationId: string;
  serviceId: string;
  keyId: string;
  samples: IngestSampleInput[];
}) {
  const [org, svc] = await Promise.all([
    OrganizationModel.findById(input.organizationId).select('settings').lean(),
    ServiceModel.findOne({
      _id: input.serviceId,
      organizationId: input.organizationId,
    })
      .select('_id isSimulated')
      .lean(),
  ]);

  if (!org || !svc) {
    throw notFound('Target service for ingestion key');
  }

  const allowedSkewMs = (org.settings?.allowedSkewSeconds ?? 300) * 1000;
  const retentionDays = org.settings?.retentionDaysMetrics ?? 30;
  const now = Date.now();
  const docsToInsert: Array<Record<string, unknown>> = [];

  for (let i = 0; i < input.samples.length; i += 1) {
    const s = input.samples[i];
    const ts = new Date(s.timestamp);
    if (Number.isNaN(ts.getTime())) {
      throw validationError('Invalid metric timestamp', [
        { field: `samples.${i}.timestamp`, message: 'Must be a valid ISO-8601 UTC timestamp' },
      ]);
    }
    if (Math.abs(now - ts.getTime()) > allowedSkewMs) {
      throw validationError(
        `Sample timestamp outside allowed skew window of ±${Math.round(allowedSkewMs / 1000)}s`,
        [
          {
            field: `samples.${i}.timestamp`,
            message: `Timestamp exceeds allowed clock skew (±${Math.round(allowedSkewMs / 1000)}s)`,
          },
        ],
      );
    }
    if (!Number.isFinite(s.value)) {
      throw validationError('Metric value must be a finite number', [
        { field: `samples.${i}.value`, message: 'Must be finite' },
      ]);
    }
    if (
      (s.metricName === 'cpu_percent' || s.metricName === 'memory_percent') &&
      (s.value < 0 || s.value > 100)
    ) {
      throw validationError('Percentage metrics must be between 0 and 100', [
        { field: `samples.${i}.value`, message: 'Must be in range [0, 100]' },
      ]);
    }
    if (s.metricName === 'error_rate' && (s.value < 0 || s.value > 1)) {
      throw validationError('error_rate must be a ratio between 0 and 1', [
        { field: `samples.${i}.value`, message: 'Must be in range [0, 1]' },
      ]);
    }

    const expectedUnit = METRIC_UNIT_MAP[s.metricName];
    if (s.unit && s.unit !== expectedUnit) {
      throw validationError(`Unit mismatch for metric "${s.metricName}"`, [
        { field: `samples.${i}.unit`, message: `Expected unit "${expectedUnit}"` },
      ]);
    }

    const safeLabels: Record<string, string> = {};
    if (s.labels) {
      const entries = Object.entries(s.labels).slice(0, 10);
      for (const [k, v] of entries) {
        safeLabels[k.slice(0, 40)] = String(v).slice(0, 80);
      }
    }

    docsToInsert.push({
      organizationId: new mongoose.Types.ObjectId(input.organizationId),
      serviceId: new mongoose.Types.ObjectId(input.serviceId),
      metricName: s.metricName,
      value: s.value,
      unit: expectedUnit,
      timestamp: ts,
      source: svc.isSimulated ? 'simulated' : 'ingested',
      labels: safeLabels,
      expiresAt: new Date(ts.getTime() + retentionDays * 24 * 60 * 60 * 1000),
    });
  }

  await MetricSampleModel.insertMany(docsToInsert, { ordered: true });

  const metricsTouched = [...new Set(input.samples.map((s) => s.metricName))];
  const queue = getQueueAdapter();
  const windowBucket = Math.floor(Date.now() / 30_000);
  for (const metricName of metricsTouched) {
    void queue
      .enqueue(
        QUEUE_NAMES.ALERT_EVALUATION,
        'evaluate-ingested',
        {
          organizationId: input.organizationId,
          serviceId: input.serviceId,
          metricName,
          source: svc.isSimulated ? 'simulated' : 'ingested',
          windowKey: `${input.serviceId}:${metricName}:${windowBucket}`,
        },
        { jobId: `eval_${input.serviceId}_${metricName}_${windowBucket}` },
      )
      .catch(() => undefined);
  }

  const last = docsToInsert[docsToInsert.length - 1];
  if (last) {
    emitOrgEvent(input.organizationId, 'metric:update', {
      serviceId: input.serviceId,
      metricName: last.metricName,
      value: last.value,
      unit: last.unit,
      timestamp: (last.timestamp as Date).toISOString(),
      source: last.source,
    });
  }

  return {
    accepted: docsToInsert.length,
    serviceId: input.serviceId,
    source: svc.isSimulated ? 'simulated' : 'ingested',
  };
}

export async function queryMetrics(params: {
  organizationId: string;
  serviceId?: string;
  metricName?: string;
  source?: 'all' | 'live' | 'ingested' | 'simulated';
  from?: Date;
  to?: Date;
  limit?: number;
}) {
  const from = params.from ?? new Date(Date.now() - 6 * 60 * 60 * 1000);
  const to = params.to ?? new Date();
  const limit = Math.min(Math.max(params.limit ?? 240, 1), 1000);

  const filter: Record<string, unknown> = {
    organizationId: new mongoose.Types.ObjectId(params.organizationId),
    timestamp: { $gte: from, $lte: to },
  };
  if (params.serviceId) {
    if (!mongoose.isValidObjectId(params.serviceId)) throw notFound('Service');
    const owns = await ServiceModel.exists({
      _id: params.serviceId,
      organizationId: params.organizationId,
    });
    if (!owns) throw notFound('Service');
    filter.serviceId = new mongoose.Types.ObjectId(params.serviceId);
  }
  if (params.metricName) filter.metricName = params.metricName;
  if (params.source && params.source !== 'all') filter.source = params.source;

  const docs = await MetricSampleModel.find(filter)
    .sort({ timestamp: -1 })
    .limit(limit)
    .lean();

  const ordered = docs.reverse();
  const sources = [...new Set(ordered.map((d) => d.source))];
  const latestTimestamp =
    ordered.length > 0 ? ordered[ordered.length - 1].timestamp.toISOString() : null;

  return {
    range: { from: from.toISOString(), to: to.toISOString() },
    sourceFilter: params.source ?? 'all',
    sourcesPresent: sources,
    latestTimestamp,
    count: ordered.length,
    samples: ordered.map((d) => ({
      id: d._id.toString(),
      serviceId: d.serviceId.toString(),
      metricName: d.metricName,
      value: d.value,
      unit: d.unit,
      timestamp: d.timestamp.toISOString(),
      source: d.source,
      labels: d.labels ?? {},
    })),
  };
}

export async function listIngestionKeys(organizationId: string) {
  const docs = await IngestionKeyModel.find({
    organizationId: new mongoose.Types.ObjectId(organizationId),
  })
    .populate('serviceId', 'name serviceKey environment isSimulated')
    .sort({ createdAt: -1 })
    .lean();

  return docs.map((k) => {
    const svc = k.serviceId as unknown as
      | { _id: mongoose.Types.ObjectId; name: string; serviceKey: string; environment: string; isSimulated: boolean }
      | null;
    return {
      id: k._id.toString(),
      name: k.name,
      keyPrefix: k.keyPrefix,
      scopes: k.scopes,
      status: k.status,
      service: svc
        ? {
            id: svc._id.toString(),
            name: svc.name,
            serviceKey: svc.serviceKey,
            environment: svc.environment,
            isSimulated: Boolean(svc.isSimulated),
          }
        : null,
      lastUsedAt: k.lastUsedAt ? k.lastUsedAt.toISOString() : null,
      expiresAt: k.expiresAt ? k.expiresAt.toISOString() : null,
      revokedAt: k.revokedAt ? k.revokedAt.toISOString() : null,
      createdAt: k.createdAt.toISOString(),
    };
  });
}

export async function createIngestionKey(input: {
  organizationId: string;
  serviceId: string;
  name: string;
  expiresInDays?: number;
  actorId: string;
  actorRole: string;
  requestId: string;
  rotatedFromKeyId?: string | null;
}) {
  const svc = await ServiceModel.findOne({
    _id: new mongoose.Types.ObjectId(input.serviceId),
    organizationId: new mongoose.Types.ObjectId(input.organizationId),
  }).lean();
  if (!svc) throw notFound('Service');

  const generated = generateIngestionKey(svc.environment);
  const expiresAt = input.expiresInDays
    ? new Date(Date.now() + input.expiresInDays * 24 * 60 * 60 * 1000)
    : null;

  const doc = await IngestionKeyModel.create({
    organizationId: svc.organizationId,
    serviceId: svc._id,
    name: input.name.trim(),
    keyPrefix: generated.prefix,
    keyHash: generated.hash,
    scopes: ['metrics:write'],
    status: 'active',
    expiresAt,
    createdBy: new mongoose.Types.ObjectId(input.actorId),
    rotatedFromKeyId: input.rotatedFromKeyId
      ? new mongoose.Types.ObjectId(input.rotatedFromKeyId)
      : null,
  });

  await recordAuditLog({
    organizationId: input.organizationId,
    actorId: input.actorId,
    actorRole: input.actorRole,
    action: input.rotatedFromKeyId ? 'ingestion_key.rotated' : 'ingestion_key.created',
    resourceType: 'ingestionKey',
    resourceId: doc._id.toString(),
    metadata: { serviceId: input.serviceId, name: doc.name, keyPrefix: doc.keyPrefix },
    requestId: input.requestId,
  });

  return {
    id: doc._id.toString(),
    name: doc.name,
    keyPrefix: doc.keyPrefix,
    // Plaintext returned ONLY ONCE upon creation/rotation; never stored or retrievable again!
    plaintextKey: generated.plaintext,
    serviceId: svc._id.toString(),
    scopes: doc.scopes,
    status: doc.status,
    expiresAt: expiresAt ? expiresAt.toISOString() : null,
    createdAt: doc.createdAt.toISOString(),
  };
}

export async function rotateIngestionKey(input: {
  organizationId: string;
  keyId: string;
  actorId: string;
  actorRole: string;
  requestId: string;
}) {
  const existing = await IngestionKeyModel.findOne({
    _id: new mongoose.Types.ObjectId(input.keyId),
    organizationId: new mongoose.Types.ObjectId(input.organizationId),
    status: 'active',
  });
  if (!existing) throw notFound('Active ingestion key');

  existing.status = 'revoked';
  existing.revokedAt = new Date();
  await existing.save();

  return createIngestionKey({
    organizationId: input.organizationId,
    serviceId: existing.serviceId.toString(),
    name: existing.name,
    actorId: input.actorId,
    actorRole: input.actorRole,
    requestId: input.requestId,
    rotatedFromKeyId: existing._id.toString(),
  });
}

export async function revokeIngestionKey(input: {
  organizationId: string;
  keyId: string;
  actorId: string;
  actorRole: string;
  requestId: string;
}) {
  const existing = await IngestionKeyModel.findOne({
    _id: new mongoose.Types.ObjectId(input.keyId),
    organizationId: new mongoose.Types.ObjectId(input.organizationId),
  });
  if (!existing) throw notFound('Ingestion key');
  if (existing.status !== 'revoked') {
    existing.status = 'revoked';
    existing.revokedAt = new Date();
    await existing.save();
  }

  await recordAuditLog({
    organizationId: input.organizationId,
    actorId: input.actorId,
    actorRole: input.actorRole,
    action: 'ingestion_key.revoked',
    resourceType: 'ingestionKey',
    resourceId: existing._id.toString(),
    metadata: { keyPrefix: existing.keyPrefix, name: existing.name },
    requestId: input.requestId,
  });
}
