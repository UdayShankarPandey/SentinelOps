import mongoose, { Schema, Types } from 'mongoose';
import {
  DATA_SOURCES,
  METRIC_NAMES,
  type DataSource,
  type MetricName,
} from '../../shared/constants.js';

export interface MetricSampleDoc {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  serviceId: Types.ObjectId;
  metricName: MetricName;
  value: number;
  unit: string;
  timestamp: Date;
  source: DataSource;
  labels: Record<string, string>;
  expiresAt: Date;
}

const metricSampleSchema = new Schema<MetricSampleDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    serviceId: { type: Schema.Types.ObjectId, ref: 'Service', required: true },
    metricName: { type: String, enum: METRIC_NAMES, required: true },
    value: { type: Number, required: true },
    unit: { type: String, required: true, maxlength: 24 },
    timestamp: { type: Date, required: true },
    source: { type: String, enum: DATA_SOURCES, required: true, default: 'live' },
    labels: { type: Schema.Types.Mixed, default: {} },
    expiresAt: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    },
  },
  {
    versionKey: false,
    collection: 'metricSamples',
  },
);

metricSampleSchema.index({ organizationId: 1, serviceId: 1, metricName: 1, timestamp: -1 });
metricSampleSchema.index({ organizationId: 1, metricName: 1, timestamp: -1 });
metricSampleSchema.index({ organizationId: 1, source: 1, timestamp: -1 });
metricSampleSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const MetricSampleModel =
  (mongoose.models.MetricSample as mongoose.Model<MetricSampleDoc>) ||
  mongoose.model<MetricSampleDoc>('MetricSample', metricSampleSchema);
