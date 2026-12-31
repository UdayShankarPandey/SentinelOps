import mongoose from 'mongoose';
import { AlertRuleModel, type AlertRuleDoc } from './alertRule.model.js';
import { ServiceModel } from '../services/service.model.js';
import { MetricSampleModel } from '../metrics/metricSample.model.js';
import { evaluateRule, type EvalSample, type EvaluableRule } from './alertEvaluator.js';
import { notFound, validationError } from '../../shared/errors.js';
import { recordAuditLog } from '../audit/audit.service.js';

export function serializeAlertRule(r: AlertRuleDoc) {
  return {
    id: r._id.toString(),
    organizationId: r.organizationId.toString(),
    name: r.name,
    description: r.description,
    enabled: r.enabled,
    detectionMethod: r.detectionMethod,
    metric: r.metric,
    operator: r.operator,
    threshold: r.threshold,
    windowSeconds: r.windowSeconds,
    minSampleCount: r.minSampleCount,
    windowSampleCount: r.windowSampleCount,
    samplesToTrigger: r.samplesToTrigger,
    baselineConfig: r.baselineConfig,
    multiSignalConditions: r.multiSignalConditions,
    multiSignalLogic: r.multiSignalLogic,
    serviceIds: r.serviceIds.map((s) => s.toString()),
    environmentScope: r.environmentScope,
    severity: r.severity,
    cooldownSeconds: r.cooldownSeconds,
    staleAfterSeconds: r.staleAfterSeconds,
    recoveryPolicy: r.recoveryPolicy,
    notificationPolicy: r.notificationPolicy,
    createdAt: new Date(r.createdAt).toISOString(),
    updatedAt: new Date(r.updatedAt).toISOString(),
  };
}

function validateRuleSemantics(input: {
  detectionMethod: string;
  samplesToTrigger: number;
  windowSampleCount: number;
  minSampleCount: number;
  multiSignalConditions?: unknown[];
}) {
  if (input.samplesToTrigger > input.windowSampleCount) {
    throw validationError('samplesToTrigger cannot exceed windowSampleCount', [
      {
        field: 'samplesToTrigger',
        message: 'Must be less than or equal to windowSampleCount',
      },
    ]);
  }
  if (input.minSampleCount > input.windowSampleCount && input.detectionMethod === 'static_threshold') {
    throw validationError('minSampleCount cannot exceed windowSampleCount for static threshold', [
      {
        field: 'minSampleCount',
        message: 'Must be less than or equal to windowSampleCount',
      },
    ]);
  }
  if (
    input.detectionMethod === 'multi_signal' &&
    (!input.multiSignalConditions || input.multiSignalConditions.length < 2)
  ) {
    throw validationError('Multi-signal rules require at least 2 conditions', [
      { field: 'multiSignalConditions', message: 'Provide at least 2 signal conditions' },
    ]);
  }
}

export async function listAlertRules(organizationId: string) {
  const docs = await AlertRuleModel.find({
    organizationId: new mongoose.Types.ObjectId(organizationId),
  })
    .sort({ createdAt: -1 })
    .lean();
  return docs.map((d) => serializeAlertRule(d as AlertRuleDoc));
}

export async function getAlertRuleById(organizationId: string, ruleId: string) {
  const doc = await AlertRuleModel.findOne({
    _id: new mongoose.Types.ObjectId(ruleId),
    organizationId: new mongoose.Types.ObjectId(organizationId),
  }).lean();
  if (!doc) throw notFound('Alert rule');
  return serializeAlertRule(doc as AlertRuleDoc);
}

export async function createAlertRule(input: {
  organizationId: string;
  actorId: string;
  actorRole: string;
  requestId: string;
  data: Record<string, unknown> & {
    name: string;
    detectionMethod: AlertRuleDoc['detectionMethod'];
    metric: AlertRuleDoc['metric'];
    operator: AlertRuleDoc['operator'];
    threshold: number;
    windowSeconds: number;
    minSampleCount: number;
    windowSampleCount: number;
    samplesToTrigger: number;
    serviceIds?: string[];
    multiSignalConditions?: AlertRuleDoc['multiSignalConditions'];
  };
}) {
  validateRuleSemantics({
    detectionMethod: input.data.detectionMethod,
    samplesToTrigger: input.data.samplesToTrigger,
    windowSampleCount: input.data.windowSampleCount,
    minSampleCount: input.data.minSampleCount,
    multiSignalConditions: input.data.multiSignalConditions,
  });

  const orgObjId = new mongoose.Types.ObjectId(input.organizationId);
  const serviceIds = input.data.serviceIds ?? [];
  if (serviceIds.length > 0) {
    const count = await ServiceModel.countDocuments({
      _id: { $in: serviceIds.map((id) => new mongoose.Types.ObjectId(id)) },
      organizationId: orgObjId,
    });
    if (count !== serviceIds.length) {
      throw notFound('One or more target services');
    }
  }

  const rule = await AlertRuleModel.create({
    ...input.data,
    organizationId: orgObjId,
    serviceIds: serviceIds.map((id) => new mongoose.Types.ObjectId(id)),
    createdBy: new mongoose.Types.ObjectId(input.actorId),
  });

  await recordAuditLog({
    organizationId: input.organizationId,
    actorId: input.actorId,
    actorRole: input.actorRole,
    action: 'alert_rule.created',
    resourceType: 'alertRule',
    resourceId: rule._id.toString(),
    metadata: {
      name: rule.name,
      detectionMethod: rule.detectionMethod,
      metric: rule.metric,
      severity: rule.severity,
    },
    requestId: input.requestId,
  });

  return serializeAlertRule(rule);
}

export async function updateAlertRule(input: {
  organizationId: string;
  ruleId: string;
  actorId: string;
  actorRole: string;
  requestId: string;
  patch: Record<string, unknown>;
}) {
  const rule = await AlertRuleModel.findOne({
    _id: new mongoose.Types.ObjectId(input.ruleId),
    organizationId: new mongoose.Types.ObjectId(input.organizationId),
  });
  if (!rule) throw notFound('Alert rule');

  const merged = {
    detectionMethod: (input.patch.detectionMethod as string) ?? rule.detectionMethod,
    samplesToTrigger: (input.patch.samplesToTrigger as number) ?? rule.samplesToTrigger,
    windowSampleCount: (input.patch.windowSampleCount as number) ?? rule.windowSampleCount,
    minSampleCount: (input.patch.minSampleCount as number) ?? rule.minSampleCount,
    multiSignalConditions:
      (input.patch.multiSignalConditions as unknown[]) ?? rule.multiSignalConditions,
  };
  validateRuleSemantics(merged);

  if (Array.isArray(input.patch.serviceIds)) {
    const ids = input.patch.serviceIds as string[];
    const count = await ServiceModel.countDocuments({
      _id: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) },
      organizationId: rule.organizationId,
    });
    if (count !== ids.length) throw notFound('One or more target services');
    rule.serviceIds = ids.map((id) => new mongoose.Types.ObjectId(id));
  }

  for (const [k, v] of Object.entries(input.patch)) {
    if (k === 'serviceIds' || k === 'organizationId' || k === 'createdBy') continue;
    (rule as unknown as Record<string, unknown>)[k] = v;
  }
  await rule.save();

  await recordAuditLog({
    organizationId: input.organizationId,
    actorId: input.actorId,
    actorRole: input.actorRole,
    action: 'alert_rule.updated',
    resourceType: 'alertRule',
    resourceId: rule._id.toString(),
    metadata: { updatedFields: Object.keys(input.patch) },
    requestId: input.requestId,
  });

  return serializeAlertRule(rule);
}

export async function deleteAlertRule(input: {
  organizationId: string;
  ruleId: string;
  actorId: string;
  actorRole: string;
  requestId: string;
}) {
  const deleted = await AlertRuleModel.findOneAndDelete({
    _id: new mongoose.Types.ObjectId(input.ruleId),
    organizationId: new mongoose.Types.ObjectId(input.organizationId),
  });
  if (!deleted) throw notFound('Alert rule');

  await recordAuditLog({
    organizationId: input.organizationId,
    actorId: input.actorId,
    actorRole: input.actorRole,
    action: 'alert_rule.deleted',
    resourceType: 'alertRule',
    resourceId: input.ruleId,
    metadata: { name: deleted.name },
    requestId: input.requestId,
  });
}

export async function previewAlertRule(input: {
  organizationId: string;
  rule: EvaluableRule;
  serviceId?: string;
  samples?: Array<{ metricName: AlertRuleDoc['metric']; value: number; timestamp: string }>;
}) {
  let evalSamples: EvalSample[] = [];
  let sourceType: 'custom' | 'historical' = 'custom';

  if (input.samples && input.samples.length > 0) {
    evalSamples = input.samples.map((s) => ({
      metricName: s.metricName,
      value: s.value,
      timestamp: new Date(s.timestamp),
    }));
  } else {
    sourceType = 'historical';
    if (!input.serviceId || !mongoose.isValidObjectId(input.serviceId)) {
      throw validationError('Provide either custom samples or a valid serviceId for historical preview');
    }
    const owns = await ServiceModel.exists({
      _id: input.serviceId,
      organizationId: input.organizationId,
    });
    if (!owns) throw notFound('Service');

    const lookbackMs = Math.max(input.rule.windowSeconds * 4, 3600) * 1000;
    const docs = await MetricSampleModel.find({
      organizationId: new mongoose.Types.ObjectId(input.organizationId),
      serviceId: new mongoose.Types.ObjectId(input.serviceId),
      timestamp: { $gte: new Date(Date.now() - lookbackMs) },
    })
      .sort({ timestamp: -1 })
      .limit(200)
      .lean();

    evalSamples = docs.map((d) => ({
      metricName: d.metricName,
      value: d.value,
      timestamp: d.timestamp,
      source: d.source,
    }));
  }

  const outcome = evaluateRule(input.rule, evalSamples, new Date());
  return {
    previewOnly: true,
    sampleOrigin: sourceType,
    samplesEvaluated: evalSamples.length,
    outcome,
  };
}
