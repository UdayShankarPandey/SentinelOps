import mongoose, { Schema, Types } from 'mongoose';
import {
  ENVIRONMENTS,
  SERVICE_STATUSES,
  type ServiceEnvironment,
  type ServiceStatus,
} from '../../shared/constants.js';

export interface ServiceDoc {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  serviceKey: string;
  name: string;
  description: string;
  baseUrl: string;
  healthPath: string;
  url: string;
  environment: ServiceEnvironment;
  ownerTeam: string;
  intervalSeconds: number;
  timeoutMs: number;
  expectedStatusMin: number;
  expectedStatusMax: number;
  enabled: boolean;
  tags: string[];
  currentStatus: ServiceStatus;
  lastCheckedAt: Date | null;
  lastLatencyMs: number | null;
  lastStatusCode: number | null;
  lastErrorCode: string | null;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  failureThreshold: number;
  recoveryThreshold: number;
  sloTargetPercent: number;
  isSimulated: boolean;
  nextCheckAt: Date;
  createdBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const serviceSchema = new Schema<ServiceDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    serviceKey: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      maxlength: 64,
    },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, default: '', maxlength: 500 },
    baseUrl: { type: String, required: true, trim: true, maxlength: 512 },
    healthPath: { type: String, default: '/health', trim: true, maxlength: 256 },
    url: { type: String, required: true, trim: true, maxlength: 768 },
    environment: { type: String, enum: ENVIRONMENTS, required: true, default: 'production' },
    ownerTeam: { type: String, default: 'platform', trim: true, maxlength: 80 },
    intervalSeconds: { type: Number, required: true, min: 30, max: 3600, default: 60 },
    timeoutMs: { type: Number, required: true, min: 500, max: 30000, default: 5000 },
    expectedStatusMin: { type: Number, default: 200, min: 100, max: 599 },
    expectedStatusMax: { type: Number, default: 299, min: 100, max: 599 },
    enabled: { type: Boolean, default: true, required: true },
    tags: { type: [String], default: [] },
    currentStatus: { type: String, enum: SERVICE_STATUSES, default: 'unknown', required: true },
    lastCheckedAt: { type: Date, default: null },
    lastLatencyMs: { type: Number, default: null },
    lastStatusCode: { type: Number, default: null },
    lastErrorCode: { type: String, default: null },
    consecutiveFailures: { type: Number, default: 0, min: 0 },
    consecutiveSuccesses: { type: Number, default: 0, min: 0 },
    failureThreshold: { type: Number, default: 3, min: 1, max: 20 },
    recoveryThreshold: { type: Number, default: 2, min: 1, max: 20 },
    sloTargetPercent: { type: Number, default: 99.9, min: 50, max: 99.999 },
    isSimulated: { type: Boolean, default: false },
    nextCheckAt: { type: Date, default: () => new Date(), required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  {
    timestamps: true,
    collection: 'services',
  },
);

serviceSchema.index({ organizationId: 1, serviceKey: 1 }, { unique: true });
serviceSchema.index({ organizationId: 1, enabled: 1, currentStatus: 1 });
serviceSchema.index({ enabled: 1, nextCheckAt: 1 });

export const ServiceModel =
  (mongoose.models.Service as mongoose.Model<ServiceDoc>) ||
  mongoose.model<ServiceDoc>('Service', serviceSchema);
