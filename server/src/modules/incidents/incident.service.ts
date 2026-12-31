import mongoose from 'mongoose';
import crypto from 'node:crypto';
import { IncidentModel, type IncidentDoc } from './incident.model.js';
import { IncidentEventModel } from './incidentEvent.model.js';
import { nextIncidentKey } from './counter.model.js';
import { AlertModel, type AlertDoc } from '../alerts/alert.model.js';
import { ServiceModel } from '../services/service.model.js';
import { MembershipModel } from '../memberships/membership.model.js';
import { findConnectedServices } from '../dependencies/dependency.service.js';
import {
  INCIDENT_ALLOWED_TRANSITIONS,
  SEVERITY_RANK,
  type DataSource,
  type IncidentSeverity,
  type IncidentStatus,
  type IncidentTransitionTarget,
  type PostmortemStatus,
  type Role,
} from '../../shared/constants.js';
import { conflict, forbidden, notFound, validationError } from '../../shared/errors.js';
import { buildCursorQuery, encodeCursor, paginateLimit } from '../../shared/pagination.js';
import { recordAuditLog } from '../audit/audit.service.js';
import { emitOrgEvent } from '../../sockets/index.js';
import { getQueueAdapter, QUEUE_NAMES } from '../../queues/index.js';

export function isValidIncidentTransition(
  current: IncidentStatus,
  target: IncidentTransitionTarget,
): boolean {
  return (INCIDENT_ALLOWED_TRANSITIONS[current] ?? []).includes(target);
}

export function resolveNextIncidentStatus(target: IncidentTransitionTarget): IncidentStatus {
  return target === 'reopened' ? 'open' : (target as IncidentStatus);
}

function mapAlertSeverityToIncident(sev: string): IncidentSeverity {
  if (sev === 'critical' || sev === 'high' || sev === 'medium' || sev === 'low') return sev;
  return 'low';
}

export function serializeIncident(inc: IncidentDoc) {
  const assignee =
    inc.assigneeId && typeof inc.assigneeId === 'object' && 'displayName' in inc.assigneeId
      ? (inc.assigneeId as unknown as {
          _id: mongoose.Types.ObjectId;
          displayName: string;
          emailNormalized?: string;
        })
      : null;

  return {
    id: inc._id.toString(),
    organizationId: inc.organizationId.toString(),
    incidentKey: inc.incidentKey,
    title: inc.title,
    description: inc.description,
    severity: inc.severity,
    status: inc.status,
    owningTeam: inc.owningTeam,
    assigneeId: assignee ? assignee._id.toString() : inc.assigneeId ? inc.assigneeId.toString() : null,
    assignee: assignee
      ? { id: assignee._id.toString(), displayName: assignee.displayName }
      : null,
    affectedServiceIds: (inc.affectedServiceIds as unknown[]).map((id) =>
      id && typeof id === 'object' && '_id' in (id as Record<string, unknown>)
        ? (id as { _id: mongoose.Types.ObjectId })._id.toString()
        : String(id),
    ),
    affectedServices: (inc.affectedServiceIds as unknown[])
      .filter((s) => Boolean(s && typeof s === 'object' && 'name' in (s as Record<string, unknown>)))
      .map((s) => {
        const obj = s as { _id: mongoose.Types.ObjectId; name: string; currentStatus: string };
        return { id: obj._id.toString(), name: obj.name, currentStatus: obj.currentStatus };
      }),
    alertIds: inc.alertIds.map((id) => id.toString()),
    correlationRationale: inc.correlationRationale,
    allowedNextTransitions: INCIDENT_ALLOWED_TRANSITIONS[inc.status] ?? [],
    openedAt: new Date(inc.openedAt).toISOString(),
    acknowledgedAt: inc.acknowledgedAt ? new Date(inc.acknowledgedAt).toISOString() : null,
    investigationStartedAt: inc.investigationStartedAt
      ? new Date(inc.investigationStartedAt).toISOString()
      : null,
    monitoringStartedAt: inc.monitoringStartedAt
      ? new Date(inc.monitoringStartedAt).toISOString()
      : null,
    resolvedAt: inc.resolvedAt ? new Date(inc.resolvedAt).toISOString() : null,
    suppressedAt: inc.suppressedAt ? new Date(inc.suppressedAt).toISOString() : null,
    suppressionReason: inc.suppressionReason ?? null,
    reopenCount: inc.reopenCount ?? 0,
    impactSummary: inc.impactSummary,
    rootCauseNotes: inc.rootCauseNotes,
    mitigationNotes: inc.mitigationNotes,
    resolutionSummary: inc.resolutionSummary,
    postmortemStatus: inc.postmortemStatus,
    postmortem: {
      summary: inc.postmortem?.summary ?? '',
      customerImpact: inc.postmortem?.customerImpact ?? '',
      detection: inc.postmortem?.detection ?? '',
      contributingFactors: inc.postmortem?.contributingFactors ?? '',
      rootCause: inc.postmortem?.rootCause ?? '',
      whatWentWell: inc.postmortem?.whatWentWell ?? '',
      whatCouldImprove: inc.postmortem?.whatCouldImprove ?? '',
      publishedAt: inc.postmortem?.publishedAt
        ? new Date(inc.postmortem.publishedAt).toISOString()
        : null,
      actionItems: (inc.postmortem?.actionItems ?? []).map((item) => ({
        id: item.id,
        title: item.title,
        ownerId: item.ownerId ? item.ownerId.toString() : null,
        dueDate: item.dueDate ? new Date(item.dueDate).toISOString() : null,
        status: item.status,
      })),
    },
    source: inc.source,
    createdAt: new Date(inc.createdAt).toISOString(),
    updatedAt: new Date(inc.updatedAt).toISOString(),
  };
}

/**
 * Resource-ownership authorization check (Blueprint Section 02 & 12):
 * - admin / sre: full incident operations within their org
 * - developer: can only work on incidents assigned to them
 * - viewer: strictly read-only
 */
function assertCanOperateIncident(
  role: Role,
  userId: string,
  incident: Pick<IncidentDoc, 'assigneeId'>,
  actionLabel: string,
): void {
  if (role === 'admin' || role === 'sre') return;
  if (role === 'developer') {
    if (incident.assigneeId && incident.assigneeId.toString() === userId) return;
    throw forbidden(`Developers may only ${actionLabel} on incidents assigned to them`);
  }
  throw forbidden(`Role "${role}" cannot ${actionLabel}`);
}

export async function appendIncidentEvent(input: {
  organizationId: string;
  incidentId: string;
  actorId: string | null;
  actorType: 'user' | 'system' | 'worker';
  eventType:
    | 'created'
    | 'status_changed'
    | 'assigned'
    | 'severity_changed'
    | 'comment'
    | 'alert_linked'
    | 'notification_sent'
    | 'notification_failed'
    | 'resolved'
    | 'reopened'
    | 'suppressed'
    | 'postmortem_updated'
    | 'exported';
  payload: Record<string, unknown>;
}) {
  return IncidentEventModel.create({
    organizationId: new mongoose.Types.ObjectId(input.organizationId),
    incidentId: new mongoose.Types.ObjectId(input.incidentId),
    actorId:
      input.actorId && mongoose.isValidObjectId(input.actorId)
        ? new mongoose.Types.ObjectId(input.actorId)
        : null,
    actorType: input.actorType,
    eventType: input.eventType,
    payload: input.payload,
  });
}

/**
 * Deterministic time-window correlation engine (Blueprint Section 08).
 * Groups related alerts from the same service OR connected dependency graph path (<=2 hops)
 * within a 15-minute window and compatible severity, recording the exact correlation rationale.
 */
export async function correlateAlertIntoIncident(input: {
  organizationId: string;
  alert: AlertDoc;
  serviceId: string;
  serviceName: string;
  owningTeam: string;
  ruleMetric: string;
  windowMinutes?: number;
}): Promise<{ incident: IncidentDoc; created: boolean }> {
  const windowMinutes = input.windowMinutes ?? 15;
  const orgObjId = new mongoose.Types.ObjectId(input.organizationId);
  const cutoff = new Date(Date.now() - windowMinutes * 60_000);

  const connectedPaths = await findConnectedServices(input.organizationId, input.serviceId, 2);
  const candidateServiceIds = [
    new mongoose.Types.ObjectId(input.serviceId),
    ...[...connectedPaths.keys()].map((id) => new mongoose.Types.ObjectId(id)),
  ];

  // Find active candidate incidents in org within correlation window
  const candidateIncidents = await IncidentModel.find({
    organizationId: orgObjId,
    status: { $in: ['open', 'acknowledged', 'investigating', 'monitoring'] },
    affectedServiceIds: { $in: candidateServiceIds },
    openedAt: { $gte: cutoff },
  }).sort({ openedAt: -1 });

  const alertRank = SEVERITY_RANK[input.alert.severity] ?? 2;
  const matched = candidateIncidents.find((inc) => {
    const incRank = SEVERITY_RANK[inc.severity] ?? 2;
    return Math.abs(incRank - alertRank) <= 2;
  });

  if (matched) {
    const rules = new Set<
      'shared_service' | 'dependency_path' | 'rule_family' | 'time_proximity' | 'manual'
    >(matched.correlationRationale?.rules ?? []);
    const paths = new Set<string>(matched.correlationRationale?.dependencyPaths ?? []);
    const reasons: string[] = [];

    const sameService = matched.affectedServiceIds.some(
      (id) => id.toString() === input.serviceId,
    );
    if (sameService) {
      rules.add('shared_service');
      reasons.push(`shared service (${input.serviceName})`);
    } else {
      for (const existingSvc of matched.affectedServiceIds) {
        const depPath = connectedPaths.get(existingSvc.toString());
        if (depPath) {
          rules.add('dependency_path');
          paths.add(depPath);
          reasons.push(`dependency path (${depPath})`);
          break;
        }
      }
    }
    rules.add('time_proximity');
    reasons.push(`within ${windowMinutes}m window`);

    // Check matching rule family (same metric)
    const existingAlerts = await AlertModel.find({
      _id: { $in: matched.alertIds },
      organizationId: orgObjId,
    })
      .select('metric')
      .lean();
    if (existingAlerts.some((ea) => ea.metric === input.ruleMetric)) {
      rules.add('rule_family');
      reasons.push(`matching metric family (${input.ruleMetric})`);
    }

    const updated = await IncidentModel.findOneAndUpdate(
      { _id: matched._id, organizationId: orgObjId },
      {
        $addToSet: {
          alertIds: input.alert._id,
          affectedServiceIds: new mongoose.Types.ObjectId(input.serviceId),
        },
        $set: {
          severity:
            SEVERITY_RANK[input.alert.severity] > SEVERITY_RANK[matched.severity]
              ? mapAlertSeverityToIncident(input.alert.severity)
              : matched.severity,
          correlationRationale: {
            rules: [...rules].filter((r) => r !== 'manual'),
            summary: `Grouped alert "${input.alert.title}" via ${reasons.join(', ')}.`.slice(0, 950),
            dependencyPaths: [...paths].slice(0, 10),
            windowMinutes,
          },
        },
      },
      { new: true },
    );

    if (updated) {
      await AlertModel.updateOne(
        { _id: input.alert._id },
        { $set: { incidentId: updated._id } },
      );

      await appendIncidentEvent({
        organizationId: input.organizationId,
        incidentId: updated._id.toString(),
        actorId: null,
        actorType: 'worker',
        eventType: 'alert_linked',
        payload: {
          alertId: input.alert._id.toString(),
          alertTitle: input.alert.title,
          metric: input.ruleMetric,
          reasons,
        },
      });

      emitOrgEvent(input.organizationId, 'incident:updated', {
        incidentId: updated._id.toString(),
        incidentKey: updated.incidentKey,
        status: updated.status,
        assigneeId: updated.assigneeId?.toString() ?? null,
        updatedAt: updated.updatedAt.toISOString(),
      });

      return { incident: updated, created: false };
    }
  }

  // No matching active incident — open a new one
  const incidentKey = await nextIncidentKey(input.organizationId);
  const now = new Date();
  const inc = await IncidentModel.create({
    organizationId: orgObjId,
    incidentKey,
    title: input.alert.title.slice(0, 200),
    description: input.alert.explanation?.summary ?? '',
    severity: mapAlertSeverityToIncident(input.alert.severity),
    status: 'open',
    owningTeam: input.owningTeam || 'platform',
    affectedServiceIds: [new mongoose.Types.ObjectId(input.serviceId)],
    alertIds: [input.alert._id],
    correlationRationale: {
      rules: ['shared_service', 'time_proximity'],
      summary: `Opened from alert "${input.alert.title}" (${input.ruleMetric}) on ${input.serviceName}.`,
      dependencyPaths: [],
      windowMinutes,
    },
    openedAt: now,
    source: input.alert.source,
    postmortemStatus: 'not_started',
  });

  await AlertModel.updateOne({ _id: input.alert._id }, { $set: { incidentId: inc._id } });

  await appendIncidentEvent({
    organizationId: input.organizationId,
    incidentId: inc._id.toString(),
    actorId: null,
    actorType: 'worker',
    eventType: 'created',
    payload: {
      incidentKey: inc.incidentKey,
      severity: inc.severity,
      sourceAlertId: input.alert._id.toString(),
      serviceName: input.serviceName,
      rationale: inc.correlationRationale.summary,
    },
  });

  emitOrgEvent(input.organizationId, 'incident:created', {
    incidentId: inc._id.toString(),
    incidentKey: inc.incidentKey,
    title: inc.title,
    severity: inc.severity,
    status: inc.status,
    affectedServiceIds: inc.affectedServiceIds.map((id) => id.toString()),
    openedAt: inc.openedAt.toISOString(),
    source: inc.source,
  });

  return { incident: inc, created: true };
}

export async function createManualIncident(input: {
  organizationId: string;
  actorId: string;
  actorRole: string;
  requestId: string;
  title: string;
  description?: string;
  severity: IncidentSeverity;
  owningTeam?: string;
  affectedServiceIds?: string[];
  impactSummary?: string;
  source?: DataSource;
}) {
  const orgObjId = new mongoose.Types.ObjectId(input.organizationId);
  const serviceIds = input.affectedServiceIds ?? [];
  if (serviceIds.length > 0) {
    const count = await ServiceModel.countDocuments({
      _id: { $in: serviceIds.map((id) => new mongoose.Types.ObjectId(id)) },
      organizationId: orgObjId,
    });
    if (count !== serviceIds.length) throw notFound('One or more affected services');
  }

  const incidentKey = await nextIncidentKey(input.organizationId);
  const inc = await IncidentModel.create({
    organizationId: orgObjId,
    incidentKey,
    title: input.title.trim(),
    description: input.description?.trim() ?? '',
    severity: input.severity,
    status: 'open',
    owningTeam: input.owningTeam?.trim() || 'platform',
    affectedServiceIds: serviceIds.map((id) => new mongoose.Types.ObjectId(id)),
    impactSummary: input.impactSummary?.trim() ?? '',
    correlationRationale: {
      rules: ['manual'],
      summary: 'Created manually by an incident responder.',
      dependencyPaths: [],
      windowMinutes: 15,
    },
    openedAt: new Date(),
    source: input.source ?? 'live',
    createdBy: new mongoose.Types.ObjectId(input.actorId),
  });

  await appendIncidentEvent({
    organizationId: input.organizationId,
    incidentId: inc._id.toString(),
    actorId: input.actorId,
    actorType: 'user',
    eventType: 'created',
    payload: { incidentKey: inc.incidentKey, title: inc.title, severity: inc.severity },
  });

  await recordAuditLog({
    organizationId: input.organizationId,
    actorId: input.actorId,
    actorRole: input.actorRole,
    action: 'incident.created',
    resourceType: 'incident',
    resourceId: inc._id.toString(),
    metadata: { incidentKey: inc.incidentKey, severity: inc.severity },
    requestId: input.requestId,
  });

  emitOrgEvent(input.organizationId, 'incident:created', {
    incidentId: inc._id.toString(),
    incidentKey: inc.incidentKey,
    title: inc.title,
    severity: inc.severity,
    status: inc.status,
    affectedServiceIds: inc.affectedServiceIds.map((id) => id.toString()),
    openedAt: inc.openedAt.toISOString(),
    source: inc.source,
  });

  return serializeIncident(inc);
}

export async function listIncidents(params: {
  organizationId: string;
  status?: IncidentStatus;
  severity?: IncidentSeverity;
  assigneeId?: string;
  serviceId?: string;
  source?: DataSource;
  search?: string;
  cursor?: string;
  limit?: number;
}) {
  const limit = paginateLimit(params.limit, 25, 100);
  const filter: Record<string, unknown> = {
    organizationId: new mongoose.Types.ObjectId(params.organizationId),
    ...buildCursorQuery('openedAt', params.cursor, 'desc'),
  };
  if (params.status) filter.status = params.status;
  if (params.severity) filter.severity = params.severity;
  if (params.assigneeId && mongoose.isValidObjectId(params.assigneeId)) {
    filter.assigneeId = new mongoose.Types.ObjectId(params.assigneeId);
  }
  if (params.serviceId && mongoose.isValidObjectId(params.serviceId)) {
    filter.affectedServiceIds = new mongoose.Types.ObjectId(params.serviceId);
  }
  if (params.source) filter.source = params.source;
  if (params.search?.trim()) {
    const escaped = params.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [
      { title: { $regex: escaped, $options: 'i' } },
      { incidentKey: { $regex: escaped, $options: 'i' } },
    ];
  }

  const docs = await IncidentModel.find(filter)
    .sort({ openedAt: -1, _id: -1 })
    .limit(limit + 1)
    .populate('assigneeId', 'displayName')
    .populate('affectedServiceIds', 'name currentStatus')
    .lean();

  const hasMore = docs.length > limit;
  const page = hasMore ? docs.slice(0, limit) : docs;
  const nextCursor =
    hasMore && page.length > 0
      ? encodeCursor(page[page.length - 1].openedAt, page[page.length - 1]._id)
      : null;

  return {
    items: page.map((d) => serializeIncident(d as IncidentDoc)),
    nextCursor,
    hasMore,
  };
}

export async function getIncidentDetail(organizationId: string, incidentId: string) {
  const doc = await IncidentModel.findOne({
    _id: new mongoose.Types.ObjectId(incidentId),
    organizationId: new mongoose.Types.ObjectId(organizationId),
  })
    .populate('assigneeId', 'displayName')
    .populate('affectedServiceIds', 'name currentStatus')
    .lean();
  if (!doc) throw notFound('Incident');

  const [alerts, events] = await Promise.all([
    AlertModel.find({
      _id: { $in: doc.alertIds },
      organizationId: doc.organizationId,
    })
      .select('title status severity metric observedValue threshold explanation occurrenceCount firstSeenAt lastSeenAt source serviceId')
      .lean(),
    IncidentEventModel.find({
      organizationId: doc.organizationId,
      incidentId: doc._id,
    })
      .sort({ createdAt: 1, _id: 1 })
      .populate('actorId', 'displayName')
      .lean(),
  ]);

  return {
    ...serializeIncident(doc as IncidentDoc),
    linkedAlerts: alerts.map((a) => ({
      id: a._id.toString(),
      title: a.title,
      status: a.status,
      severity: a.severity,
      metric: a.metric,
      observedValue: a.observedValue,
      threshold: a.threshold,
      explanation: a.explanation,
      occurrenceCount: a.occurrenceCount,
      firstSeenAt: a.firstSeenAt.toISOString(),
      lastSeenAt: a.lastSeenAt.toISOString(),
      source: a.source,
      serviceId: a.serviceId.toString(),
    })),
    timeline: events.map((e) => {
      const actor = e.actorId as unknown as
        | { _id: mongoose.Types.ObjectId; displayName: string }
        | null;
      return {
        id: e._id.toString(),
        actorType: e.actorType,
        actor: actor ? { id: actor._id.toString(), displayName: actor.displayName } : null,
        eventType: e.eventType,
        payload: e.payload ?? {},
        createdAt: e.createdAt.toISOString(),
      };
    }),
  };
}

export async function transitionIncidentStatus(input: {
  organizationId: string;
  incidentId: string;
  target: IncidentTransitionTarget;
  reason?: string;
  resolutionSummary?: string;
  rootCauseNotes?: string;
  mitigationNotes?: string;
  actorId: string;
  actorRole: Role;
  requestId: string;
}) {
  const inc = await IncidentModel.findOne({
    _id: new mongoose.Types.ObjectId(input.incidentId),
    organizationId: new mongoose.Types.ObjectId(input.organizationId),
  });
  if (!inc) throw notFound('Incident');

  assertCanOperateIncident(input.actorRole, input.actorId, inc, 'transition status');

  // Suppression requires SRE/Admin strictly
  if (input.target === 'suppressed' && input.actorRole !== 'admin' && input.actorRole !== 'sre') {
    throw forbidden('Only SRE or Admin can suppress an incident');
  }

  if (!isValidIncidentTransition(inc.status, input.target)) {
    throw conflict(
      `Invalid transition from "${inc.status}" to "${input.target}". Allowed: ${
        (INCIDENT_ALLOWED_TRANSITIONS[inc.status] ?? []).join(', ') || 'none'
      }`,
      'INVALID_TRANSITION',
    );
  }

  if ((input.target === 'reopened' || input.target === 'suppressed') && !input.reason?.trim()) {
    throw validationError(`A reason is required when transitioning to "${input.target}"`, [
      { field: 'reason', message: 'Provide a clear reason' },
    ]);
  }

  const previousStatus = inc.status;
  const nextStatus = resolveNextIncidentStatus(input.target);
  const now = new Date();

  inc.status = nextStatus;
  if (input.target === 'acknowledged' && !inc.acknowledgedAt) {
    inc.acknowledgedAt = now;
    if (!inc.assigneeId) inc.assigneeId = new mongoose.Types.ObjectId(input.actorId);
  }
  if (input.target === 'investigating' && !inc.investigationStartedAt) {
    inc.investigationStartedAt = now;
  }
  if (input.target === 'monitoring' && !inc.monitoringStartedAt) {
    inc.monitoringStartedAt = now;
  }
  if (input.target === 'resolved') {
    inc.resolvedAt = now;
    if (!inc.acknowledgedAt) inc.acknowledgedAt = now;
    if (input.resolutionSummary !== undefined) inc.resolutionSummary = input.resolutionSummary.trim();
    if (input.rootCauseNotes !== undefined) inc.rootCauseNotes = input.rootCauseNotes.trim();
    if (input.mitigationNotes !== undefined) inc.mitigationNotes = input.mitigationNotes.trim();
  }
  if (input.target === 'reopened') {
    inc.resolvedAt = null;
    inc.suppressedAt = null;
    inc.reopenCount = (inc.reopenCount ?? 0) + 1;
  }
  if (input.target === 'suppressed') {
    inc.suppressedAt = now;
    inc.suppressionReason = input.reason!.trim();
  }

  await inc.save();

  const eventType =
    input.target === 'resolved'
      ? 'resolved'
      : input.target === 'reopened'
        ? 'reopened'
        : input.target === 'suppressed'
          ? 'suppressed'
          : 'status_changed';

  await appendIncidentEvent({
    organizationId: input.organizationId,
    incidentId: inc._id.toString(),
    actorId: input.actorId,
    actorType: 'user',
    eventType,
    payload: {
      from: previousStatus,
      to: nextStatus,
      action: input.target,
      reason: input.reason?.trim() ?? null,
      resolutionSummary: input.resolutionSummary?.trim() ?? null,
    },
  });

  await recordAuditLog({
    organizationId: input.organizationId,
    actorId: input.actorId,
    actorRole: input.actorRole,
    action: `incident.${eventType}`,
    resourceType: 'incident',
    resourceId: inc._id.toString(),
    metadata: { incidentKey: inc.incidentKey, from: previousStatus, to: nextStatus },
    requestId: input.requestId,
  });

  emitOrgEvent(input.organizationId, 'incident:updated', {
    incidentId: inc._id.toString(),
    incidentKey: inc.incidentKey,
    status: inc.status,
    assigneeId: inc.assigneeId?.toString() ?? null,
    updatedAt: inc.updatedAt.toISOString(),
  });

  return serializeIncident(inc);
}

export async function assignIncident(input: {
  organizationId: string;
  incidentId: string;
  assigneeId: string | null;
  actorId: string;
  actorRole: Role;
  requestId: string;
}) {
  const inc = await IncidentModel.findOne({
    _id: new mongoose.Types.ObjectId(input.incidentId),
    organizationId: new mongoose.Types.ObjectId(input.organizationId),
  });
  if (!inc) throw notFound('Incident');

  let targetName = 'Unassigned';
  if (input.assigneeId) {
    const member = await MembershipModel.findOne({
      organizationId: inc.organizationId,
      userId: new mongoose.Types.ObjectId(input.assigneeId),
      status: 'active',
    })
      .populate('userId', 'displayName')
      .lean();
    if (!member) throw notFound('Active organization member');
    targetName =
      (member.userId as unknown as { displayName: string })?.displayName ?? input.assigneeId;
  }

  const prevAssignee = inc.assigneeId?.toString() ?? null;
  inc.assigneeId = input.assigneeId ? new mongoose.Types.ObjectId(input.assigneeId) : null;
  await inc.save();

  await appendIncidentEvent({
    organizationId: input.organizationId,
    incidentId: inc._id.toString(),
    actorId: input.actorId,
    actorType: 'user',
    eventType: 'assigned',
    payload: { previousAssigneeId: prevAssignee, newAssigneeId: input.assigneeId, assigneeName: targetName },
  });

  await recordAuditLog({
    organizationId: input.organizationId,
    actorId: input.actorId,
    actorRole: input.actorRole,
    action: 'incident.assigned',
    resourceType: 'incident',
    resourceId: inc._id.toString(),
    metadata: { incidentKey: inc.incidentKey, assigneeId: input.assigneeId },
    requestId: input.requestId,
  });

  emitOrgEvent(input.organizationId, 'incident:updated', {
    incidentId: inc._id.toString(),
    incidentKey: inc.incidentKey,
    status: inc.status,
    assigneeId: inc.assigneeId?.toString() ?? null,
    updatedAt: inc.updatedAt.toISOString(),
  });

  if (input.assigneeId) {
    void getQueueAdapter()
      .enqueue(QUEUE_NAMES.NOTIFICATIONS, 'incident-assigned', {
        organizationId: input.organizationId,
        userIds: [input.assigneeId],
        type: 'incident_assigned',
        severity: inc.severity,
        title: `Assigned: ${inc.incidentKey}`,
        summary: inc.title,
        resourceType: 'incident',
        resourceId: inc._id.toString(),
        incidentId: inc._id.toString(),
      })
      .catch(() => undefined);
  }

  return serializeIncident(inc);
}

export async function updateIncidentDetails(input: {
  organizationId: string;
  incidentId: string;
  actorId: string;
  actorRole: Role;
  requestId: string;
  patch: Partial<{
    title: string;
    description: string;
    severity: IncidentSeverity;
    owningTeam: string;
    impactSummary: string;
    rootCauseNotes: string;
    mitigationNotes: string;
    resolutionSummary: string;
  }>;
}) {
  const inc = await IncidentModel.findOne({
    _id: new mongoose.Types.ObjectId(input.incidentId),
    organizationId: new mongoose.Types.ObjectId(input.organizationId),
  });
  if (!inc) throw notFound('Incident');
  assertCanOperateIncident(input.actorRole, input.actorId, inc, 'update details');

  const prevSeverity = inc.severity;
  if (input.patch.title !== undefined) inc.title = input.patch.title.trim();
  if (input.patch.description !== undefined) inc.description = input.patch.description.trim();
  if (input.patch.severity !== undefined) inc.severity = input.patch.severity;
  if (input.patch.owningTeam !== undefined) inc.owningTeam = input.patch.owningTeam.trim();
  if (input.patch.impactSummary !== undefined) inc.impactSummary = input.patch.impactSummary.trim();
  if (input.patch.rootCauseNotes !== undefined) inc.rootCauseNotes = input.patch.rootCauseNotes.trim();
  if (input.patch.mitigationNotes !== undefined) inc.mitigationNotes = input.patch.mitigationNotes.trim();
  if (input.patch.resolutionSummary !== undefined) {
    inc.resolutionSummary = input.patch.resolutionSummary.trim();
  }
  await inc.save();

  if (input.patch.severity && input.patch.severity !== prevSeverity) {
    await appendIncidentEvent({
      organizationId: input.organizationId,
      incidentId: inc._id.toString(),
      actorId: input.actorId,
      actorType: 'user',
      eventType: 'severity_changed',
      payload: { from: prevSeverity, to: input.patch.severity },
    });
  }

  emitOrgEvent(input.organizationId, 'incident:updated', {
    incidentId: inc._id.toString(),
    incidentKey: inc.incidentKey,
    status: inc.status,
    assigneeId: inc.assigneeId?.toString() ?? null,
    updatedAt: inc.updatedAt.toISOString(),
  });

  return serializeIncident(inc);
}

export async function addIncidentComment(input: {
  organizationId: string;
  incidentId: string;
  actorId: string;
  actorRole: Role;
  message: string;
}) {
  const inc = await IncidentModel.findOne({
    _id: new mongoose.Types.ObjectId(input.incidentId),
    organizationId: new mongoose.Types.ObjectId(input.organizationId),
  });
  if (!inc) throw notFound('Incident');

  assertCanOperateIncident(input.actorRole, input.actorId, inc, 'add notes');

  const ev = await appendIncidentEvent({
    organizationId: input.organizationId,
    incidentId: inc._id.toString(),
    actorId: input.actorId,
    actorType: 'user',
    eventType: 'comment',
    payload: { message: input.message.trim() },
  });

  return {
    id: ev._id.toString(),
    eventType: ev.eventType,
    payload: ev.payload,
    createdAt: ev.createdAt.toISOString(),
  };
}

export async function listIncidentEvents(params: {
  organizationId: string;
  incidentId: string;
  cursor?: string;
  limit?: number;
}) {
  const exists = await IncidentModel.exists({
    _id: new mongoose.Types.ObjectId(params.incidentId),
    organizationId: new mongoose.Types.ObjectId(params.organizationId),
  });
  if (!exists) throw notFound('Incident');

  const limit = paginateLimit(params.limit, 50, 200);
  const docs = await IncidentEventModel.find({
    organizationId: new mongoose.Types.ObjectId(params.organizationId),
    incidentId: new mongoose.Types.ObjectId(params.incidentId),
    ...buildCursorQuery('createdAt', params.cursor, 'asc'),
  })
    .sort({ createdAt: 1, _id: 1 })
    .limit(limit + 1)
    .populate('actorId', 'displayName')
    .lean();

  const hasMore = docs.length > limit;
  const page = hasMore ? docs.slice(0, limit) : docs;
  const nextCursor =
    hasMore && page.length > 0
      ? encodeCursor(page[page.length - 1].createdAt, page[page.length - 1]._id)
      : null;

  return {
    items: page.map((e) => {
      const actor = e.actorId as unknown as
        | { _id: mongoose.Types.ObjectId; displayName: string }
        | null;
      return {
        id: e._id.toString(),
        actorType: e.actorType,
        actor: actor ? { id: actor._id.toString(), displayName: actor.displayName } : null,
        eventType: e.eventType,
        payload: e.payload ?? {},
        createdAt: e.createdAt.toISOString(),
      };
    }),
    nextCursor,
    hasMore,
  };
}

export async function updateIncidentPostmortem(input: {
  organizationId: string;
  incidentId: string;
  actorId: string;
  actorRole: Role;
  requestId: string;
  postmortemStatus: PostmortemStatus;
  postmortem: {
    summary?: string;
    customerImpact?: string;
    detection?: string;
    contributingFactors?: string;
    rootCause?: string;
    whatWentWell?: string;
    whatCouldImprove?: string;
    actionItems?: Array<{
      id?: string;
      title: string;
      ownerId?: string | null;
      dueDate?: string | null;
      status: 'open' | 'in_progress' | 'done';
    }>;
  };
}) {
  const inc = await IncidentModel.findOne({
    _id: new mongoose.Types.ObjectId(input.incidentId),
    organizationId: new mongoose.Types.ObjectId(input.organizationId),
  });
  if (!inc) throw notFound('Incident');

  assertCanOperateIncident(input.actorRole, input.actorId, inc, 'edit postmortem');

  inc.postmortemStatus = input.postmortemStatus;
  if (input.postmortem.summary !== undefined) inc.postmortem.summary = input.postmortem.summary;
  if (input.postmortem.customerImpact !== undefined) {
    inc.postmortem.customerImpact = input.postmortem.customerImpact;
  }
  if (input.postmortem.detection !== undefined) inc.postmortem.detection = input.postmortem.detection;
  if (input.postmortem.contributingFactors !== undefined) {
    inc.postmortem.contributingFactors = input.postmortem.contributingFactors;
  }
  if (input.postmortem.rootCause !== undefined) inc.postmortem.rootCause = input.postmortem.rootCause;
  if (input.postmortem.whatWentWell !== undefined) {
    inc.postmortem.whatWentWell = input.postmortem.whatWentWell;
  }
  if (input.postmortem.whatCouldImprove !== undefined) {
    inc.postmortem.whatCouldImprove = input.postmortem.whatCouldImprove;
  }
  if (input.postmortem.actionItems !== undefined) {
    inc.postmortem.actionItems = input.postmortem.actionItems.map((item) => ({
      id: item.id || `act_${crypto.randomUUID().slice(0, 8)}`,
      title: item.title,
      ownerId: item.ownerId && mongoose.isValidObjectId(item.ownerId)
        ? new mongoose.Types.ObjectId(item.ownerId)
        : null,
      dueDate: item.dueDate ? new Date(item.dueDate) : null,
      status: item.status,
    }));
  }
  if (input.postmortemStatus === 'published' && !inc.postmortem.publishedAt) {
    inc.postmortem.publishedAt = new Date();
  }
  await inc.save();

  await appendIncidentEvent({
    organizationId: input.organizationId,
    incidentId: inc._id.toString(),
    actorId: input.actorId,
    actorType: 'user',
    eventType: 'postmortem_updated',
    payload: { postmortemStatus: inc.postmortemStatus },
  });

  await recordAuditLog({
    organizationId: input.organizationId,
    actorId: input.actorId,
    actorRole: input.actorRole,
    action: 'incident.postmortem_updated',
    resourceType: 'incident',
    resourceId: inc._id.toString(),
    metadata: { incidentKey: inc.incidentKey, postmortemStatus: inc.postmortemStatus },
    requestId: input.requestId,
  });

  return serializeIncident(inc);
}

export async function buildIncidentExport(input: {
  organizationId: string;
  incidentId: string;
  format: 'json' | 'markdown';
  actorId: string;
  actorRole: string;
  requestId: string;
}) {
  const detail = await getIncidentDetail(input.organizationId, input.incidentId);

  await appendIncidentEvent({
    organizationId: input.organizationId,
    incidentId: detail.id,
    actorId: input.actorId,
    actorType: 'user',
    eventType: 'exported',
    payload: { format: input.format },
  });

  await recordAuditLog({
    organizationId: input.organizationId,
    actorId: input.actorId,
    actorRole: input.actorRole,
    action: 'incident.exported',
    resourceType: 'incident',
    resourceId: detail.id,
    metadata: { incidentKey: detail.incidentKey, format: input.format },
    requestId: input.requestId,
  });

  if (input.format === 'json') {
    return {
      contentType: 'application/json; charset=utf-8',
      filename: `${detail.incidentKey}-report.json`,
      body: JSON.stringify(detail, null, 2),
    };
  }

  const timelineLines = detail.timeline.map(
    (e) =>
      `- **${e.createdAt}** — \`${e.eventType}\` (${e.actor?.displayName ?? e.actorType}): ${JSON.stringify(e.payload)}`,
  );
  const actionLines =
    detail.postmortem.actionItems.length > 0
      ? detail.postmortem.actionItems.map(
          (a) => `- [${a.status === 'done' ? 'x' : ' '}] ${a.title} (status: ${a.status}${a.dueDate ? `, due: ${a.dueDate.slice(0, 10)}` : ''})`,
        )
      : ['- None recorded'];

  const md = [
    `# ${detail.incidentKey}: ${detail.title}`,
    '',
    `- **Status:** ${detail.status}`,
    `- **Severity:** ${detail.severity}`,
    `- **Source:** ${detail.source === 'simulated' ? 'SIMULATED DEMO DATA' : detail.source}`,
    `- **Owner / Assignee:** ${detail.assignee?.displayName ?? 'Unassigned'} (Team: ${detail.owningTeam})`,
    `- **Opened:** ${detail.openedAt}`,
    `- **Acknowledged:** ${detail.acknowledgedAt ?? 'N/A'}`,
    `- **Resolved:** ${detail.resolvedAt ?? 'N/A'}`,
    `- **Postmortem Status:** ${detail.postmortemStatus}`,
    '',
    '## Correlation Rationale',
    detail.correlationRationale.summary || 'N/A',
    '',
    '## Summary',
    detail.postmortem.summary || detail.description || 'N/A',
    '',
    '## Customer / User Impact',
    detail.postmortem.customerImpact || detail.impactSummary || 'N/A',
    '',
    '## Detection',
    detail.postmortem.detection || `${detail.linkedAlerts.length} linked alert(s)`,
    '',
    '## Timeline (Derived from Immutable Events)',
    ...timelineLines,
    '',
    '## Contributing Factors',
    detail.postmortem.contributingFactors || 'N/A',
    '',
    '## Root Cause',
    detail.postmortem.rootCause || detail.rootCauseNotes || 'Unknown / under investigation',
    '',
    '## Mitigation & Resolution Notes',
    detail.mitigationNotes || 'N/A',
    '',
    detail.resolutionSummary || 'N/A',
    '',
    '## What Went Well',
    detail.postmortem.whatWentWell || 'N/A',
    '',
    '## What Could Improve',
    detail.postmortem.whatCouldImprove || 'N/A',
    '',
    '## Corrective Action Items',
    ...actionLines,
    '',
    `_Exported from SentinelOps at ${new Date().toISOString()} UTC._`,
  ].join('\n');

  return {
    contentType: 'text/markdown; charset=utf-8',
    filename: `${detail.incidentKey}-postmortem.md`,
    body: md,
  };
}
