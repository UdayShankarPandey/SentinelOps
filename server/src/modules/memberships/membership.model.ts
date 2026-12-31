import mongoose, { Schema, Types } from 'mongoose';
import { MEMBERSHIP_STATUSES, ROLES, type MembershipStatus, type Role } from '../../shared/constants.js';

export interface MembershipDoc {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  userId: Types.ObjectId;
  role: Role;
  status: MembershipStatus;
  canViewAudit: boolean;
  invitedBy: Types.ObjectId | null;
  joinedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const membershipSchema = new Schema<MembershipDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: ROLES, required: true, default: 'viewer' },
    status: { type: String, enum: MEMBERSHIP_STATUSES, required: true, default: 'active' },
    canViewAudit: { type: Boolean, default: false },
    invitedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    joinedAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    collection: 'memberships',
  },
);

membershipSchema.index({ organizationId: 1, userId: 1 }, { unique: true });
membershipSchema.index({ userId: 1, status: 1 });
membershipSchema.index({ organizationId: 1, status: 1, role: 1 });

export const MembershipModel =
  (mongoose.models.Membership as mongoose.Model<MembershipDoc>) ||
  mongoose.model<MembershipDoc>('Membership', membershipSchema);
