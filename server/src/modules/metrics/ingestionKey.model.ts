import mongoose, { Schema, Types } from 'mongoose';

export interface IngestionKeyDoc {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  serviceId: Types.ObjectId;
  name: string;
  keyPrefix: string;
  keyHash: string;
  scopes: string[];
  status: 'active' | 'revoked';
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  createdBy: Types.ObjectId;
  rotatedFromKeyId: Types.ObjectId | null;
  revokedAt: Date | null;
  createdAt: Date;
}

const ingestionKeySchema = new Schema<IngestionKeyDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    serviceId: { type: Schema.Types.ObjectId, ref: 'Service', required: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    keyPrefix: { type: String, required: true, maxlength: 24 },
    keyHash: { type: String, required: true, unique: true, select: false },
    scopes: { type: [String], default: ['metrics:write'] },
    status: { type: String, enum: ['active', 'revoked'], default: 'active', required: true },
    lastUsedAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    rotatedFromKeyId: { type: Schema.Types.ObjectId, ref: 'IngestionKey', default: null },
    revokedAt: { type: Date, default: null },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    collection: 'ingestionKeys',
  },
);

ingestionKeySchema.index({ organizationId: 1, serviceId: 1, status: 1 });

export const IngestionKeyModel =
  (mongoose.models.IngestionKey as mongoose.Model<IngestionKeyDoc>) ||
  mongoose.model<IngestionKeyDoc>('IngestionKey', ingestionKeySchema);
