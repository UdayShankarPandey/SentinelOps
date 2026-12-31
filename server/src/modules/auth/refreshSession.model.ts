import mongoose, { Schema, Types } from 'mongoose';

export interface RefreshSessionDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  tokenHash: string;
  familyId: string;
  replacedByHash: string | null;
  expiresAt: Date;
  revokedAt: Date | null;
  revokedReason: string | null;
  deviceInfo: string | null;
  ipAddress: string | null;
  createdAt: Date;
}

const refreshSessionSchema = new Schema<RefreshSessionDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    tokenHash: { type: String, required: true, unique: true, index: true },
    familyId: { type: String, required: true, index: true },
    replacedByHash: { type: String, default: null },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    revokedReason: { type: String, default: null },
    deviceInfo: { type: String, default: null, maxlength: 256 },
    ipAddress: { type: String, default: null, maxlength: 64 },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    collection: 'refreshSessions',
  },
);

refreshSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
refreshSessionSchema.index({ userId: 1, revokedAt: 1 });

export const RefreshSessionModel =
  (mongoose.models.RefreshSession as mongoose.Model<RefreshSessionDoc>) ||
  mongoose.model<RefreshSessionDoc>('RefreshSession', refreshSessionSchema);
