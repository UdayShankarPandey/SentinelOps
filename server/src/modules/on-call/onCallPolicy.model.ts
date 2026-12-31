import mongoose, { Schema, Types } from 'mongoose';
import { INCIDENT_SEVERITIES, type IncidentSeverity } from '../../shared/constants.js';

export interface EscalationStep {
  order: number;
  delayMinutes: number;
  targetUserIds: Types.ObjectId[];
  notifyRole: string | null;
}

export interface OnCallPolicyDoc {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  name: string;
  description: string;
  team: string;
  escalationSteps: EscalationStep[];
  activeResponderIds: Types.ObjectId[];
  severityFilter: IncidentSeverity[];
  enabled: boolean;
  createdBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const escalationStepSchema = new Schema<EscalationStep>(
  {
    order: { type: Number, required: true, min: 1 },
    delayMinutes: { type: Number, required: true, min: 0, max: 1440 },
    targetUserIds: { type: [Schema.Types.ObjectId], ref: 'User', default: [] },
    notifyRole: { type: String, default: null },
  },
  { _id: false },
);

const onCallPolicySchema = new Schema<OnCallPolicyDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    name: { type: String, required: true, trim: true, maxlength: 140 },
    description: { type: String, default: '', maxlength: 500 },
    team: { type: String, required: true, trim: true, maxlength: 80 },
    escalationSteps: { type: [escalationStepSchema], default: [] },
    activeResponderIds: { type: [Schema.Types.ObjectId], ref: 'User', default: [] },
    severityFilter: {
      type: [String],
      enum: INCIDENT_SEVERITIES,
      default: ['critical', 'high'],
    },
    enabled: { type: Boolean, default: true, required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  {
    timestamps: true,
    collection: 'onCallPolicies',
  },
);

onCallPolicySchema.index({ organizationId: 1, enabled: 1 });

export const OnCallPolicyModel =
  (mongoose.models.OnCallPolicy as mongoose.Model<OnCallPolicyDoc>) ||
  mongoose.model<OnCallPolicyDoc>('OnCallPolicy', onCallPolicySchema);
