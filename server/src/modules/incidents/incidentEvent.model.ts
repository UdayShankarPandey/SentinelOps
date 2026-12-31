import mongoose, { Schema, Types } from 'mongoose';
import { INCIDENT_EVENT_TYPES, type IncidentEventType } from '../../shared/constants.js';

export interface IncidentEventDoc {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  incidentId: Types.ObjectId;
  actorId: Types.ObjectId | null;
  actorType: 'user' | 'system' | 'worker';
  eventType: IncidentEventType;
  payload: Record<string, unknown>;
  createdAt: Date;
}

const incidentEventSchema = new Schema<IncidentEventDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    incidentId: { type: Schema.Types.ObjectId, ref: 'Incident', required: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    actorType: { type: String, enum: ['user', 'system', 'worker'], required: true, default: 'user' },
    eventType: { type: String, enum: INCIDENT_EVENT_TYPES, required: true },
    payload: { type: Schema.Types.Mixed, default: {} },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    collection: 'incidentEvents',
  },
);

incidentEventSchema.index({ organizationId: 1, incidentId: 1, createdAt: 1, _id: 1 });

// Derived timeline events are immutable.
const blockMutation = function (next: (err?: Error) => void) {
  next(new Error('incidentEvents collection is immutable and append-only.'));
};

incidentEventSchema.pre('updateOne', blockMutation);
incidentEventSchema.pre('updateMany', blockMutation);
incidentEventSchema.pre('findOneAndUpdate', blockMutation);
incidentEventSchema.pre('deleteOne', blockMutation);
incidentEventSchema.pre('deleteMany', blockMutation);

export const IncidentEventModel =
  (mongoose.models.IncidentEvent as mongoose.Model<IncidentEventDoc>) ||
  mongoose.model<IncidentEventDoc>('IncidentEvent', incidentEventSchema);
