import mongoose, { Schema, Types } from 'mongoose';
import {
  COMPARISON_OPERATORS,
  DETECTION_METHODS,
  ENVIRONMENTS,
  METRIC_NAMES,
  SEVERITIES,
  type ComparisonOperator,
  type DetectionMethod,
  type MetricName,
  type ServiceEnvironment,
  type Severity,
} from '../../shared/constants.js';

export interface MultiSignalCondition {
  metric: MetricName;
  operator: ComparisonOperator;
  threshold: number;
  minSampleCount: number;
}

export interface AlertRuleDoc {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  name: string;
  description: string;
  enabled: boolean;
  detectionMethod: DetectionMethod;
  metric: MetricName;
  operator: ComparisonOperator;
  threshold: number;
  windowSeconds: number;
  minSampleCount: number;
  windowSampleCount: number;
  samplesToTrigger: number;
  baselineConfig: {
    zScoreThreshold: number;
    dispersionType: 'stddev' | 'mad';
    direction: 'above' | 'below' | 'both';
    baselineSamples: number;
  };
  multiSignalConditions: MultiSignalCondition[];
  multiSignalLogic: 'all' | 'any';
  serviceIds: Types.ObjectId[];
  environmentScope: ServiceEnvironment | null;
  severity: Severity;
  cooldownSeconds: number;
  staleAfterSeconds: number;
  recoveryPolicy: {
    consecutiveSuccesses: number;
    resolveOnRecovery: boolean;
    autoResolveAfterMinutes: number | null;
  };
  notificationPolicy: {
    notifyRoles: string[];
    notifyAssignee: boolean;
    suppressDuringMaintenance: boolean;
  };
  createdBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const multiSignalConditionSchema = new Schema<MultiSignalCondition>(
  {
    metric: { type: String, enum: METRIC_NAMES, required: true },
    operator: { type: String, enum: COMPARISON_OPERATORS, required: true },
    threshold: { type: Number, required: true },
    minSampleCount: { type: Number, default: 1, min: 1, max: 100 },
  },
  { _id: false },
);

const alertRuleSchema = new Schema<AlertRuleDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    name: { type: String, required: true, trim: true, maxlength: 140 },
    description: { type: String, default: '', maxlength: 500 },
    enabled: { type: Boolean, default: true, required: true },
    detectionMethod: {
      type: String,
      enum: DETECTION_METHODS,
      required: true,
      default: 'static_threshold',
    },
    metric: { type: String, enum: METRIC_NAMES, required: true },
    operator: { type: String, enum: COMPARISON_OPERATORS, required: true, default: 'gt' },
    threshold: { type: Number, required: true },
    windowSeconds: { type: Number, required: true, min: 30, max: 86400, default: 300 },
    minSampleCount: { type: Number, required: true, min: 1, max: 500, default: 3 },
    windowSampleCount: { type: Number, required: true, min: 1, max: 100, default: 5 },
    samplesToTrigger: { type: Number, required: true, min: 1, max: 100, default: 3 },
    baselineConfig: {
      zScoreThreshold: { type: Number, default: 3, min: 0.5, max: 10 },
      dispersionType: { type: String, enum: ['stddev', 'mad'], default: 'mad' },
      direction: { type: String, enum: ['above', 'below', 'both'], default: 'above' },
      baselineSamples: { type: Number, default: 12, min: 5, max: 200 },
    },
    multiSignalConditions: { type: [multiSignalConditionSchema], default: [] },
    multiSignalLogic: { type: String, enum: ['all', 'any'], default: 'all' },
    serviceIds: { type: [Schema.Types.ObjectId], ref: 'Service', default: [] },
    environmentScope: { type: String, enum: [...ENVIRONMENTS, null], default: null },
    severity: { type: String, enum: SEVERITIES, required: true, default: 'high' },
    cooldownSeconds: { type: Number, default: 180, min: 0, max: 86400 },
    staleAfterSeconds: { type: Number, default: 600, min: 60, max: 86400 },
    recoveryPolicy: {
      consecutiveSuccesses: { type: Number, default: 2, min: 1, max: 20 },
      resolveOnRecovery: { type: Boolean, default: true },
      autoResolveAfterMinutes: { type: Number, default: null },
    },
    notificationPolicy: {
      notifyRoles: { type: [String], default: ['admin', 'sre'] },
      notifyAssignee: { type: Boolean, default: true },
      suppressDuringMaintenance: { type: Boolean, default: true },
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  {
    timestamps: true,
    collection: 'alertRules',
  },
);

alertRuleSchema.index({ organizationId: 1, enabled: 1, metric: 1 });
alertRuleSchema.index({ organizationId: 1, createdAt: -1 });

export const AlertRuleModel =
  (mongoose.models.AlertRule as mongoose.Model<AlertRuleDoc>) ||
  mongoose.model<AlertRuleDoc>('AlertRule', alertRuleSchema);
