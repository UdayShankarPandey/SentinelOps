import mongoose from 'mongoose';
import { AlertModel, type AlertDoc } from './alert.model.js';
import { AlertRuleModel, type AlertRuleDoc } from '../alert-rules/alertRule.model.js';
import { evaluateRule, type EvalSample } from '../alert-rules/alertEvaluator.js';
import { ServiceModel } from '../services/service.model.js';
import { MetricSampleModel } from '../metrics/metricSample.model.js';
import { OrganizationModel } from '../organizations/organization.model.js';
import { SuppressionWindowModel } from '../suppressions/suppression.model.js';
import { MembershipModel } from '../memberships/membership.model.js';
import { sha256Hex } from '../../shared/crypto.js';
import { buildCursorQuery, encodeCursor, paginateLimit } from '../../shared/pagination.js';
import { conflict, notFound } from '../../shared/errors.js';
import { recordAuditLog } from '../audit/audit.service.js';
import { emitOrgEvent } from '../../sockets/index.js';
import { getQueueAdapter, QUEUE_NAMES } from '../../queues/index.js';
import { correlateAlertIntoIncident } from '../incidents/incident.service.js';
import type { AlertStatus, DataSource, Severity } from '../../shared/constants.js';

export function buildAlertFingerprint(
  organizationId: string,
  ruleId: string,
  serviceId: string,
  groupingLabels: Record<string, string> = {},
): string {
  const sortedEntries = Object.entries(groupingLabels)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join(',');
  return sha256Hex(`${organizationId}|${ruleId}|${serviceId}|${sortedEntries}`);
}

export function serializeAlert(
  a: Omit<AlertDoc, 'serviceId' | 'ruleId'> & { serviceId?: unknown; ruleId?: unknown },
) {
  const svcObj =
    a.serviceId && typeof a.serviceId === 'object' && 'name' in (a.serviceId as Record<string, unknown>)
      ? (a.serviceId as { _id: mongoose.Types.ObjectId; name: string; serviceKey: string; environment: string })
      : null;
  const ruleObj =
    a.ruleId && typeof a.ruleId === 'object' && 'name' in (a.ruleId as Record<string, unknown>)
      ? (a.ruleId as { _id: mongoose.Types.ObjectId; name: string })
      : null;

  return {
    id: a._id.toString(),
    organizationId: a.organizationId.toString(),
    ruleId: ruleObj ? ruleObj._id.toString() : String(a.ruleId),
    ruleName: ruleObj?.name ?? null,
    serviceId: svcObj ? svcObj._id.toString() : String(a.serviceId),
    serviceName: svcObj?.name ?? null,
    serviceEnvironment: svcObj?.environment ?? null,
    fingerprint: a.fingerprint,
    groupingLabels: a.groupingLabels ?? {},
    title: a.title,
    status: a.status,
    isActive: a.isActive,
    severity: a.severity,
    detectionMethod: a.detectionMethod,
    metric: a.metric,
    observedValue: a.observedValue,
    threshold: a.threshold,
    explanation: a.explanation,
    source: a.source,
    firstSeenAt: new Date(a.firstSeenAt).toISOString(),
    lastSeenAt: new Date(a.lastSeenAt).toISOString(),
    acknowledgedAt: a.acknowledgedAt ? new Date(a.acknowledgedAt).toISOString() : null,
    resolvedAt: a.resolvedAt ? new Date(a.resolvedAt).toISOString() : null,
    cooldownUntil: a.cooldownUntil ? new Date(a.cooldownUntil).toISOString() : null,
    occurrenceCount: a.occurrenceCount,
    consecutiveBreaches: a.consecutiveBreaches,
    consecutiveRecoveries: a.consecutiveRecoveries,
    incidentId: a.incidentId ? a.incidentId.toString() : null,
    stateHistory: (a.stateHistory ?? []).map((h) => ({
      status: h.status,
      at: new Date(h.at).toISOString(),
      reason: h.reason,
    })),
  };
}

async function isServiceSuppressed(
  organizationId: mongoose.Types.ObjectId,
  serviceId: mongoose.Types.ObjectId,
  now: Date,
): Promise<boolean> {
  const window = await SuppressionWindowModel.findOne({
    organizationId,
    active: true,
    startsAt: { $lte: now },
    endsAt: { $gte: now },
    $or: [{ serviceIds: { $size: 0 } }, { serviceIds: serviceId }],
  })
    .select('_id')
    .lean();
  return Boolean(window);
}

/**
 * Atomic upsert of an active alert with unique partial fingerprint protection.
 * Safe when two workers evaluate the same rule/service concurrently!
 */
export async function upsertBreachedAlert(input: {
  organizationId: string;
  rule: AlertRuleDoc;
  serviceId: string;
  serviceName: string;
  source: DataSource;
  observedValue: number;
  threshold: number;
  summary: string;
  details: Record<string, unknown>;
  sampleCount: number;
  breachCount: number;
  windowKey: string;
  now?: Date;
}): Promise<{ alert: AlertDoc; created: boolean; suppressed: boolean; quotaExceeded: boolean }> {
  const now = input.now ?? new Date();
  const orgObjId = new mongoose.Types.ObjectId(input.organizationId);
  const svcObjId = new mongoose.Types.ObjectId(input.serviceId);
  const fingerprint = buildAlertFingerprint(
    input.organizationId,
    input.rule._id.toString(),
    input.serviceId,
    { metric: input.rule.metric },
  );

  // Check suppression window first
  const suppressed = await isServiceSuppressed(orgObjId, svcObjId, now);

  // Try updating existing active alert first (fast path)
  const existing = await AlertModel.findOne({
    organizationId: orgObjId,
    fingerprint,
    isActive: true,
  });

  if (existing) {
    // Idempotency: if already evaluated this exact windowKey, skip double-incrementing
    if (existing.lastEvaluatedWindowKey === input.windowKey) {
      return { alert: existing, created: false, suppressed, quotaExceeded: false };
    }
    const nextStatus: AlertStatus =
      existing.status === 'acknowledged'
        ? 'acknowledged'
        : suppressed
          ? 'suppressed'
          : 'firing';
    const historyPush =
      nextStatus !== existing.status
        ? [{ status: nextStatus, at: now, reason: suppressed ? 'Suppression window active' : 'Continued rule breach' }]
        : [];

    const updated = await AlertModel.findOneAndUpdate(
      { _id: existing._id, isActive: true },
      {
        $set: {
          lastSeenAt: now,
          observedValue: input.observedValue,
          threshold: input.threshold,
          status: nextStatus,
          isActive: nextStatus !== 'suppressed',
          consecutiveRecoveries: 0,
          lastEvaluatedWindowKey: input.windowKey,
          explanation: {
            summary: input.summary,
            details: input.details,
            sampleCount: input.sampleCount,
            breachCount: input.breachCount,
          },
        },
        $inc: { occurrenceCount: 1, consecutiveBreaches: 1 },
        ...(historyPush.length ? { $push: { stateHistory: { $each: historyPush } } } : {}),
      },
      { new: true },
    );

    if (updated) {
      emitOrgEvent(input.organizationId, 'alert:updated', {
        alertId: updated._id.toString(),
        status: updated.status,
        occurrenceCount: updated.occurrenceCount,
        lastSeenAt: updated.lastSeenAt.toISOString(),
        serviceId: input.serviceId,
      });
      return { alert: updated, created: false, suppressed, quotaExceeded: false };
    }
  }

  // Per-organization alert storm quota guard (applies only to newly created alerts)
  const org = await OrganizationModel.findById(orgObjId).select('settings.alertQuotaPerHour').lean();
  const quotaPerHour = org?.settings?.alertQuotaPerHour ?? 200;
  const recentAlertCount = await AlertModel.countDocuments({
    organizationId: orgObjId,
    createdAt: { $gte: new Date(now.getTime() - 3600_000) },
  });
  if (recentAlertCount >= quotaPerHour && !suppressed) {
    // Still avoid crashing — return skipped flag clearly
    const placeholder = await AlertModel.findOne({ organizationId: orgObjId, fingerprint }).sort({
      createdAt: -1,
    });
    if (placeholder) {
      return { alert: placeholder, created: false, suppressed: false, quotaExceeded: true };
    }
  }

  // Atomic create guarded by partial unique index { organizationId, fingerprint } where isActive: true
  const initialStatus: AlertStatus = suppressed ? 'suppressed' : 'firing';
  try {
    const createdDoc = await AlertModel.create({
      organizationId: orgObjId,
      ruleId: input.rule._id,
      serviceId: svcObjId,
      fingerprint,
      groupingLabels: { metric: input.rule.metric },
      title: `${input.rule.name} on ${input.serviceName}`,
      status: initialStatus,
      isActive: !suppressed,
      severity: input.rule.severity,
      detectionMethod: input.rule.detectionMethod,
      metric: input.rule.metric,
      observedValue: input.observedValue,
      threshold: input.threshold,
      explanation: {
        summary: input.summary,
        details: input.details,
        sampleCount: input.sampleCount,
        breachCount: input.breachCount,
      },
      source: input.source,
      firstSeenAt: now,
      lastSeenAt: now,
      cooldownUntil:
        input.rule.cooldownSeconds > 0
          ? new Date(now.getTime() + input.rule.cooldownSeconds * 1000)
          : null,
      occurrenceCount: 1,
      consecutiveBreaches: 1,
      consecutiveRecoveries: 0,
      lastEvaluatedWindowKey: input.windowKey,
      stateHistory: [
        {
          status: initialStatus,
          at: now,
          reason: suppressed ? 'Created during active suppression window' : input.summary.slice(0, 220),
        },
      ],
    });

    emitOrgEvent(input.organizationId, 'alert:created', {
      alertId: createdDoc._id.toString(),
      severity: createdDoc.severity,
      serviceId: input.serviceId,
      firstSeenAt: createdDoc.firstSeenAt.toISOString(),
      title: createdDoc.title,
      source: createdDoc.source,
    });

    return { alert: createdDoc, created: true, suppressed, quotaExceeded: false };
  } catch (err) {
    // Concurrent worker won the insert race (E11000) — update the winner atomically!
    if ((err as { code?: number }).code === 11000) {
      const winner = await AlertModel.findOneAndUpdate(
        { organizationId: orgObjId, fingerprint, isActive: true },
        {
          $set: {
            lastSeenAt: now,
            observedValue: input.observedValue,
            consecutiveRecoveries: 0,
          },
          $inc: { occurrenceCount: 1, consecutiveBreaches: 1 },
        },
        { new: true },
      );
      if (winner) {
        emitOrgEvent(input.organizationId, 'alert:updated', {
          alertId: winner._id.toString(),
          status: winner.status,
          occurrenceCount: winner.occurrenceCount,
          lastSeenAt: winner.lastSeenAt.toISOString(),
          serviceId: input.serviceId,
        });
        return { alert: winner, created: false, suppressed, quotaExceeded: false };
      }
    }
    throw err;
  }
}

export async function handleRuleRecovery(input: {
  organizationId: string;
  rule: AlertRuleDoc;
  serviceId: string;
  observedValue: number | null;
  summary: string;
  now?: Date;
}): Promise<void> {
  if (!input.rule.recoveryPolicy?.resolveOnRecovery) return;
  const now = input.now ?? new Date();
  const fingerprint = buildAlertFingerprint(
    input.organizationId,
    input.rule._id.toString(),
    input.serviceId,
    { metric: input.rule.metric },
  );

  const active = await AlertModel.findOne({
    organizationId: new mongoose.Types.ObjectId(input.organizationId),
    fingerprint,
    isActive: true,
  });
  if (!active) return;

  const requiredRecoveries = input.rule.recoveryPolicy.consecutiveSuccesses ?? 2;
  const nextRecoveries = active.consecutiveRecoveries + 1;
  const cooldownExpired = !active.cooldownUntil || now.getTime() >= active.cooldownUntil.getTime();

  if (nextRecoveries >= requiredRecoveries && cooldownExpired) {
    active.status = 'resolved';
    active.isActive = false;
    active.resolvedAt = now;
    active.consecutiveRecoveries = nextRecoveries;
    if (input.observedValue !== null) active.observedValue = input.observedValue;
    active.lastSeenAt = now;
    active.stateHistory.push({
      status: 'resolved',
      at: now,
      reason: `Auto-resolved after ${nextRecoveries} consecutive healthy evaluations`,
    });
    await active.save();

    emitOrgEvent(input.organizationId, 'alert:updated', {
      alertId: active._id.toString(),
      status: 'resolved',
      occurrenceCount: active.occurrenceCount,
      lastSeenAt: now.toISOString(),
      serviceId: input.serviceId,
    });
  } else {
    active.consecutiveRecoveries = nextRecoveries;
    active.lastSeenAt = now;
    await active.save();
  }
}

/**
 * Evaluates all enabled alert rules scoped to a given service, deduplicates alerts,
 * correlates firing alerts into incidents, and queues notifications separately.
 */
export async function evaluateRulesForService(input: {
  organizationId: string;
  serviceId: string;
  metricName?: string;
  source: DataSource;
  windowKey: string;
}) {
  const orgObjId = new mongoose.Types.ObjectId(input.organizationId);
  const svc = await ServiceModel.findOne({ _id: input.serviceId, organizationId: orgObjId }).lean();
  if (!svc || !svc.enabled) return { evaluated: 0, breached: 0 };

  const ruleQuery: Record<string, unknown> = {
    organizationId: orgObjId,
    enabled: true,
    $and: [
      { $or: [{ serviceIds: { $size: 0 } }, { serviceIds: svc._id }] },
      { $or: [{ environmentScope: null }, { environmentScope: svc.environment }] },
    ],
  };

  const rules = await AlertRuleModel.find(ruleQuery);
  if (rules.length === 0) return { evaluated: 0, breached: 0 };

  // Fetch recent samples covering the widest rule window
  const maxLookbackSec = Math.max(...rules.map((r) => Math.max(r.windowSeconds * 4, r.staleAfterSeconds, 1800)));
  const rawSamples = await MetricSampleModel.find({
    organizationId: orgObjId,
    serviceId: svc._id,
    timestamp: { $gte: new Date(Date.now() - maxLookbackSec * 1000) },
  })
    .sort({ timestamp: -1 })
    .limit(400)
    .lean();

  const samples: EvalSample[] = rawSamples.map((s) => ({
    metricName: s.metricName,
    value: s.value,
    timestamp: s.timestamp,
    source: s.source,
  }));

  let breachedCount = 0;

  for (const rule of rules) {
    if (
      input.metricName &&
      rule.detectionMethod !== 'multi_signal' &&
      rule.metric !== input.metricName
    ) {
      continue;
    }
    const outcome = evaluateRule(rule, samples, new Date());

    if (outcome.status === 'breached') {
      breachedCount += 1;
      const upsertRes = await upsertBreachedAlert({
        organizationId: input.organizationId,
        rule,
        serviceId: svc._id.toString(),
        serviceName: svc.name,
        source: input.source,
        observedValue: outcome.observedValue ?? 0,
        threshold: outcome.threshold,
        summary: outcome.summary,
        details: outcome.details,
        sampleCount: outcome.sampleCount,
        breachCount: outcome.breachCount,
        windowKey: `${input.windowKey}:${rule._id.toString()}`,
      });

      // Only correlate into an incident if newly created and not suppressed/quota-blocked
      if (upsertRes.created && !upsertRes.suppressed && !upsertRes.quotaExceeded) {
        const incidentRes = await correlateAlertIntoIncident({
          organizationId: input.organizationId,
          alert: upsertRes.alert,
          serviceId: svc._id.toString(),
          serviceName: svc.name,
          owningTeam: svc.ownerTeam,
          ruleMetric: rule.metric,
        });

        // Queue notification separately — delivery failures NEVER roll back alert/incident persistence!
        try {
          const rolesToNotify = rule.notificationPolicy?.notifyRoles?.length
            ? rule.notificationPolicy.notifyRoles
            : ['admin', 'sre'];
          const recipients = await MembershipModel.find({
            organizationId: orgObjId,
            role: { $in: rolesToNotify },
            status: 'active',
          })
            .select('userId')
            .lean();

          if (recipients.length > 0) {
            await getQueueAdapter().enqueue(
              QUEUE_NAMES.NOTIFICATIONS,
              'alert-incident-notify',
              {
                organizationId: input.organizationId,
                userIds: recipients.map((r) => r.userId.toString()),
                type: incidentRes.created ? 'incident_created' : 'alert_firing',
                severity: upsertRes.alert.severity,
                title: incidentRes.created
                  ? `${incidentRes.incident.incidentKey}: ${incidentRes.incident.title}`
                  : upsertRes.alert.title,
                summary: outcome.summary.slice(0, 300),
                resourceType: 'incident',
                resourceId: incidentRes.incident._id.toString(),
                incidentId: incidentRes.incident._id.toString(),
              },
              { attempts: 3, backoffMs: 1000 },
            );
          }
        } catch {
          // Intentionally decoupled: notification queue errors never revert alert or incident
        }
      }
    } else if (outcome.status === 'ok') {
      await handleRuleRecovery({
        organizationId: input.organizationId,
        rule,
        serviceId: svc._id.toString(),
        observedValue: outcome.observedValue,
        summary: outcome.summary,
      });
    }
    // insufficient_data & stale_data intentionally do NOT trigger or resolve alerts
  }

  return { evaluated: rules.length, breached: breachedCount };
}

export async function listAlerts(params: {
  organizationId: string;
  status?: AlertStatus;
  severity?: Severity;
  serviceId?: string;
  ruleId?: string;
  source?: DataSource;
  search?: string;
  cursor?: string;
  limit?: number;
}) {
  const limit = paginateLimit(params.limit, 25, 100);
  const filter: Record<string, unknown> = {
    organizationId: new mongoose.Types.ObjectId(params.organizationId),
    ...buildCursorQuery('lastSeenAt', params.cursor, 'desc'),
  };
  if (params.status) filter.status = params.status;
  if (params.severity) filter.severity = params.severity;
  if (params.serviceId && mongoose.isValidObjectId(params.serviceId)) {
    filter.serviceId = new mongoose.Types.ObjectId(params.serviceId);
  }
  if (params.ruleId && mongoose.isValidObjectId(params.ruleId)) {
    filter.ruleId = new mongoose.Types.ObjectId(params.ruleId);
  }
  if (params.source) filter.source = params.source;
  if (params.search?.trim()) {
    const escaped = params.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.title = { $regex: escaped, $options: 'i' };
  }

  const docs = await AlertModel.find(filter)
    .sort({ lastSeenAt: -1, _id: -1 })
    .limit(limit + 1)
    .populate('serviceId', 'name serviceKey environment')
    .populate('ruleId', 'name')
    .lean();

  const hasMore = docs.length > limit;
  const page = hasMore ? docs.slice(0, limit) : docs;
  const nextCursor =
    hasMore && page.length > 0
      ? encodeCursor(page[page.length - 1].lastSeenAt, page[page.length - 1]._id)
      : null;

  return {
    items: page.map((a) => serializeAlert(a as AlertDoc)),
    nextCursor,
    hasMore,
  };
}

export async function getAlertById(organizationId: string, alertId: string) {
  const doc = await AlertModel.findOne({
    _id: new mongoose.Types.ObjectId(alertId),
    organizationId: new mongoose.Types.ObjectId(organizationId),
  })
    .populate('serviceId', 'name serviceKey environment')
    .populate('ruleId', 'name')
    .lean();
  if (!doc) throw notFound('Alert');
  return serializeAlert(doc as AlertDoc);
}

export async function transitionAlertStatus(input: {
  organizationId: string;
  alertId: string;
  target: 'acknowledged' | 'resolved' | 'suppressed';
  reason?: string;
  actorId: string;
  actorRole: string;
  requestId: string;
}) {
  const alert = await AlertModel.findOne({
    _id: new mongoose.Types.ObjectId(input.alertId),
    organizationId: new mongoose.Types.ObjectId(input.organizationId),
  });
  if (!alert) throw notFound('Alert');

  if (alert.status === 'resolved' && input.target !== 'resolved') {
    throw conflict('Cannot change status of an already resolved alert');
  }

  const now = new Date();
  alert.status = input.target;
  alert.isActive = input.target === 'acknowledged';
  if (input.target === 'acknowledged') {
    alert.acknowledgedAt = now;
    alert.acknowledgedBy = new mongoose.Types.ObjectId(input.actorId);
  }
  if (input.target === 'resolved') {
    alert.resolvedAt = now;
  }
  alert.stateHistory.push({
    status: input.target,
    at: now,
    reason: (input.reason || `Manually ${input.target}`).slice(0, 240),
  });
  await alert.save();

  await recordAuditLog({
    organizationId: input.organizationId,
    actorId: input.actorId,
    actorRole: input.actorRole,
    action: `alert.${input.target}`,
    resourceType: 'alert',
    resourceId: alert._id.toString(),
    metadata: { reason: input.reason ?? null },
    requestId: input.requestId,
  });

  emitOrgEvent(input.organizationId, 'alert:updated', {
    alertId: alert._id.toString(),
    status: alert.status,
    occurrenceCount: alert.occurrenceCount,
    lastSeenAt: alert.lastSeenAt.toISOString(),
    serviceId: alert.serviceId.toString(),
  });

  return serializeAlert(alert);
}
