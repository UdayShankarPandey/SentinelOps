import mongoose, { Schema, Types } from 'mongoose';
import {
  HEALTH_CHECK_STATUSES,
  type HealthCheckStatus,
} from '../../shared/constants.js';

export interface HealthCheckDoc {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  serviceId: Types.ObjectId;
  checkedAt: Date;
  status: HealthCheckStatus;
  latencyMs: number;
  statusCode: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  responseSizeBytes: number;
  source: 'live' | 'simulated';
  jobId: string | null;
  expiresAt: Date;
}

const healthCheckSchema = new Schema<HealthCheckDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    serviceId: { type: Schema.Types.ObjectId, ref: 'Service', required: true },
    checkedAt: { type: Date, required: true, default: () => new Date() },
    status: { type: String, enum: HEALTH_CHECK_STATUSES, required: true },
    latencyMs: { type: Number, required: true, min: 0 },
    statusCode: { type: Number, default: null },
    errorCode: { type: String, default: null, maxlength: 64 },
    errorMessage: { type: String, default: null, maxlength: 300 },
    responseSizeBytes: { type: Number, default: 0, min: 0 },
    source: { type: String, enum: ['live', 'simulated'], required: true, default: 'live' },
    jobId: { type: String, default: null },
    expiresAt: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    },
  },
  {
    versionKey: false,
    collection: 'healthChecks',
  },
);

healthCheckSchema.index({ organizationId: 1, serviceId: 1, checkedAt: -1, _id: -1 });
healthCheckSchema.index({ organizationId: 1, checkedAt: -1 });
healthCheckSchema.index(
  { organizationId: 1, jobId: 1 },
  { unique: true, partialFilterExpression: { jobId: { $type: 'string' } } },
);
healthCheckSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const HealthCheckModel =
  (mongoose.models.HealthCheck as mongoose.Model<HealthCheckDoc>) ||
  mongoose.model<HealthCheckDoc>('HealthCheck', healthCheckSchema);
