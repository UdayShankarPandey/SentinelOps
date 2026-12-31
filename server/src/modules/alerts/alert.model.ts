import mongoose, { Schema, Types } from 'mongoose';
import {
  ALERT_STATUSES,
  DATA_SOURCES,
  DETECTION_METHODS,
  METRIC_NAMES,
  SEVERITIES,
  type AlertStatus,
  type DataSource,
  type DetectionMethod,
  type MetricName,
  type Severity,
} from '../../shared/constants.js';

export interface AlertStateHistoryEntry {
  status: AlertStatus;
  at: Date;
  reason: string;
}

export interface AlertDoc {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  ruleId: Types.ObjectId;
  serviceId: Types.ObjectId;
  fingerprint: string;
  groupingLabels: Record<string, string>;
  title: string;
  status: AlertStatus;
  isActive: boolean;
  severity: Severity;
  detectionMethod: DetectionMethod;
  metric: MetricName;
  observedValue: number;
  threshold: number;
  explanation: {
    summary: string;
    details: Record<string, unknown>;
    sampleCount: number;
    breachCount: number;
  };
  source: DataSource;
  firstSeenAt: Date;
  lastSeenAt: Date;
  acknowledgedAt: Date | null;
  acknowledgedBy: Types.ObjectId | null;
  resolvedAt: Date | null;
  cooldownUntil: Date | null;
  occurrenceCount: number;
  consecutiveBreaches: number;
  consecutiveRecoveries: number;
  incidentId: Types.ObjectId | null;
  lastEvaluatedWindowKey: string | null;
  stateHistory: AlertStateHistoryEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const stateHistorySchema = new Schema<AlertStateHistoryEntry>(
  {
    status: { type: String, enum: ALERT_STATUSES, required: true },
    at: { type: Date, required: true },
    reason: { type: String, required: true, maxlength: 240 },
  },
  { _id: false },
);

const alertSchema = new Schema<AlertDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    ruleId: { type: Schema.Types.ObjectId, ref: 'AlertRule', required: true },
    serviceId: { type: Schema.Types.ObjectId, ref: 'Service', required: true },
    fingerprint: { type: String, required: true, maxlength: 128 },
    groupingLabels: { type: Schema.Types.Mixed, default: {} },
    title: { type: String, required: true, maxlength: 200 },
    status: { type: String, enum: ALERT_STATUSES, required: true, default: 'pending' },
    isActive: { type: Boolean, required: true, default: true },
    severity: { type: String, enum: SEVERITIES, required: true },
    detectionMethod: { type: String, enum: DETECTION_METHODS, required: true },
    metric: { type: String, enum: METRIC_NAMES, required: true },
    observedValue: { type: Number, required: true },
    threshold: { type: Number, required: true },
    explanation: {
      summary: { type: String, required: true, maxlength: 600 },
      details: { type: Schema.Types.Mixed, default: {} },
      sampleCount: { type: Number, default: 0 },
      breachCount: { type: Number, default: 0 },
    },
    source: { type: String, enum: DATA_SOURCES, required: true, default: 'live' },
    firstSeenAt: { type: Date, required: true },
    lastSeenAt: { type: Date, required: true },
    acknowledgedAt: { type: Date, default: null },
    acknowledgedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    resolvedAt: { type: Date, default: null },
    cooldownUntil: { type: Date, default: null },
    occurrenceCount: { type: Number, required: true, default: 1, min: 1 },
    consecutiveBreaches: { type: Number, required: true, default: 1, min: 0 },
    consecutiveRecoveries: { type: Number, required: true, default: 0, min: 0 },
    incidentId: { type: Schema.Types.ObjectId, ref: 'Incident', default: null },
    lastEvaluatedWindowKey: { type: String, default: null },
    stateHistory: { type: [stateHistorySchema], default: [] },
  },
  {
    timestamps: true,
    collection: 'alerts',
  },
);

// Unique active-fingerprint constraint prevents duplicate active alerts under concurrent workers.
alertSchema.index(
  { organizationId: 1, fingerprint: 1 },
  { unique: true, partialFilterExpression: { isActive: true } },
);
alertSchema.index({ organizationId: 1, status: 1, lastSeenAt: -1, _id: -1 });
alertSchema.index({ organizationId: 1, serviceId: 1, isActive: 1 });
alertSchema.index({ organizationId: 1, incidentId: 1 });

export const AlertModel =
  (mongoose.models.Alert as mongoose.Model<AlertDoc>) ||
  mongoose.model<AlertDoc>('Alert', alertSchema);
