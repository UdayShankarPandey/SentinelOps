import mongoose, { Schema, Types } from 'mongoose';

export interface SuppressionWindowDoc {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  name: string;
  reason: string;
  serviceIds: Types.ObjectId[];
  startsAt: Date;
  endsAt: Date;
  active: boolean;
  createdBy: Types.ObjectId | null;
  createdAt: Date;
}

const suppressionSchema = new Schema<SuppressionWindowDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    name: { type: String, required: true, trim: true, maxlength: 140 },
    reason: { type: String, required: true, trim: true, maxlength: 500 },
    serviceIds: { type: [Schema.Types.ObjectId], ref: 'Service', default: [] },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    active: { type: Boolean, default: true, required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    collection: 'suppressionWindows',
  },
);

suppressionSchema.index({ organizationId: 1, active: 1, startsAt: 1, endsAt: 1 });

export const SuppressionWindowModel =
  (mongoose.models.SuppressionWindow as mongoose.Model<SuppressionWindowDoc>) ||
  mongoose.model<SuppressionWindowDoc>('SuppressionWindow', suppressionSchema);
