import mongoose, { Schema, Types } from 'mongoose';

export interface MaintenanceWindow {
  id: string;
  label: string;
  startsAt: Date;
  endsAt: Date;
}

export interface OrganizationSettings {
  retentionDaysHealthChecks: number;
  retentionDaysMetrics: number;
  alertQuotaPerHour: number;
  defaultCheckIntervalSeconds: number;
  allowedSkewSeconds: number;
  isDemo: boolean;
  timezone: string;
  sloTargetPercent: number;
  maintenanceWindows: MaintenanceWindow[];
}

export interface OrganizationDoc {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  createdBy: Types.ObjectId;
  settings: OrganizationSettings;
  createdAt: Date;
  updatedAt: Date;
}

const maintenanceWindowSchema = new Schema<MaintenanceWindow>(
  {
    id: { type: String, required: true },
    label: { type: String, required: true, maxlength: 120 },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
  },
  { _id: false },
);

const organizationSchema = new Schema<OrganizationDoc>(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      maxlength: 64,
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    settings: {
      retentionDaysHealthChecks: { type: Number, default: 30, min: 1, max: 365 },
      retentionDaysMetrics: { type: Number, default: 30, min: 1, max: 365 },
      alertQuotaPerHour: { type: Number, default: 200, min: 10, max: 10000 },
      defaultCheckIntervalSeconds: { type: Number, default: 60, min: 30, max: 3600 },
      allowedSkewSeconds: { type: Number, default: 300, min: 30, max: 3600 },
      isDemo: { type: Boolean, default: false },
      timezone: { type: String, default: 'UTC', maxlength: 64 },
      sloTargetPercent: { type: Number, default: 99.9, min: 50, max: 99.999 },
      maintenanceWindows: { type: [maintenanceWindowSchema], default: [] },
    },
  },
  {
    timestamps: true,
    collection: 'organizations',
  },
);

export const OrganizationModel =
  (mongoose.models.Organization as mongoose.Model<OrganizationDoc>) ||
  mongoose.model<OrganizationDoc>('Organization', organizationSchema);
