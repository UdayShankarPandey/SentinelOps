import mongoose, { Schema, Types } from 'mongoose';
import {
  DATA_SOURCES,
  INCIDENT_SEVERITIES,
  INCIDENT_STATUSES,
  POSTMORTEM_STATUSES,
  type DataSource,
  type IncidentSeverity,
  type IncidentStatus,
  type PostmortemStatus,
} from '../../shared/constants.js';

export interface PostmortemActionItem {
  id: string;
  title: string;
  ownerId: Types.ObjectId | null;
  dueDate: Date | null;
  status: 'open' | 'in_progress' | 'done';
}

export interface PostmortemData {
  summary: string;
  customerImpact: string;
  detection: string;
  contributingFactors: string;
  rootCause: string;
  whatWentWell: string;
  whatCouldImprove: string;
  actionItems: PostmortemActionItem[];
  publishedAt: Date | null;
}

export interface CorrelationRationale {
  rules: Array<'shared_service' | 'dependency_path' | 'rule_family' | 'time_proximity' | 'manual'>;
  summary: string;
  dependencyPaths: string[];
  windowMinutes: number;
}

export interface IncidentDoc {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  incidentKey: string;
  title: string;
  description: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  owningTeam: string;
  assigneeId: Types.ObjectId | null;
  affectedServiceIds: Types.ObjectId[];
  alertIds: Types.ObjectId[];
  correlationRationale: CorrelationRationale;
  openedAt: Date;
  acknowledgedAt: Date | null;
  investigationStartedAt: Date | null;
  monitoringStartedAt: Date | null;
  resolvedAt: Date | null;
  suppressedAt: Date | null;
  suppressionReason: string | null;
  reopenCount: number;
  impactSummary: string;
  rootCauseNotes: string;
  mitigationNotes: string;
  resolutionSummary: string;
  postmortemStatus: PostmortemStatus;
  postmortem: PostmortemData;
  source: DataSource;
  createdBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const actionItemSchema = new Schema<PostmortemActionItem>(
  {
    id: { type: String, required: true },
    title: { type: String, required: true, maxlength: 240 },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    dueDate: { type: Date, default: null },
    status: { type: String, enum: ['open', 'in_progress', 'done'], default: 'open' },
  },
  { _id: false },
);

const incidentSchema = new Schema<IncidentDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    incidentKey: { type: String, required: true, maxlength: 32 },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, default: '', maxlength: 4000 },
    severity: { type: String, enum: INCIDENT_SEVERITIES, required: true, default: 'high' },
    status: { type: String, enum: INCIDENT_STATUSES, required: true, default: 'open' },
    owningTeam: { type: String, default: 'platform', trim: true, maxlength: 80 },
    assigneeId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    affectedServiceIds: { type: [Schema.Types.ObjectId], ref: 'Service', default: [] },
    alertIds: { type: [Schema.Types.ObjectId], ref: 'Alert', default: [] },
    correlationRationale: {
      rules: { type: [String], default: ['manual'] },
      summary: { type: String, default: 'Manually created incident', maxlength: 1000 },
      dependencyPaths: { type: [String], default: [] },
      windowMinutes: { type: Number, default: 15 },
    },
    openedAt: { type: Date, required: true, default: () => new Date() },
    acknowledgedAt: { type: Date, default: null },
    investigationStartedAt: { type: Date, default: null },
    monitoringStartedAt: { type: Date, default: null },
    resolvedAt: { type: Date, default: null },
    suppressedAt: { type: Date, default: null },
    suppressionReason: { type: String, default: null, maxlength: 500 },
    reopenCount: { type: Number, default: 0, min: 0 },
    impactSummary: { type: String, default: '', maxlength: 2000 },
    rootCauseNotes: { type: String, default: '', maxlength: 4000 },
    mitigationNotes: { type: String, default: '', maxlength: 4000 },
    resolutionSummary: { type: String, default: '', maxlength: 4000 },
    postmortemStatus: {
      type: String,
      enum: POSTMORTEM_STATUSES,
      default: 'not_started',
      required: true,
    },
    postmortem: {
      summary: { type: String, default: '', maxlength: 4000 },
      customerImpact: { type: String, default: '', maxlength: 3000 },
      detection: { type: String, default: '', maxlength: 2000 },
      contributingFactors: { type: String, default: '', maxlength: 3000 },
      rootCause: { type: String, default: '', maxlength: 3000 },
      whatWentWell: { type: String, default: '', maxlength: 3000 },
      whatCouldImprove: { type: String, default: '', maxlength: 3000 },
      actionItems: { type: [actionItemSchema], default: [] },
      publishedAt: { type: Date, default: null },
    },
    source: { type: String, enum: DATA_SOURCES, required: true, default: 'live' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  {
    timestamps: true,
    collection: 'incidents',
  },
);

incidentSchema.index({ organizationId: 1, incidentKey: 1 }, { unique: true });
incidentSchema.index({ organizationId: 1, status: 1, openedAt: -1, _id: -1 });
incidentSchema.index({ organizationId: 1, assigneeId: 1, status: 1 });
incidentSchema.index({ organizationId: 1, affectedServiceIds: 1, status: 1 });

export const IncidentModel =
  (mongoose.models.Incident as mongoose.Model<IncidentDoc>) ||
  mongoose.model<IncidentDoc>('Incident', incidentSchema);
