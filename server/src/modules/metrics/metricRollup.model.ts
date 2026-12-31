import mongoose, { Schema, Types } from 'mongoose';
import {
  DATA_SOURCES,
  METRIC_NAMES,
  type DataSource,
  type MetricName,
} from '../../shared/constants.js';

export interface MetricRollupDoc {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  serviceId: Types.ObjectId;
  metricName: MetricName;
  granularity: '5m' | '1h';
  bucketStart: Date;
  count: number;
  sum: number;
  min: number;
  max: number;
  avg: number;
  p95: number;
  source: DataSource;
}

const metricRollupSchema = new Schema<MetricRollupDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    serviceId: { type: Schema.Types.ObjectId, ref: 'Service', required: true },
    metricName: { type: String, enum: METRIC_NAMES, required: true },
    granularity: { type: String, enum: ['5m', '1h'], required: true },
    bucketStart: { type: Date, required: true },
    count: { type: Number, required: true, min: 1 },
    sum: { type: Number, required: true },
    min: { type: Number, required: true },
    max: { type: Number, required: true },
    avg: { type: Number, required: true },
    p95: { type: Number, required: true },
    source: { type: String, enum: DATA_SOURCES, required: true },
  },
  {
    versionKey: false,
    collection: 'metricRollups',
  },
);

metricRollupSchema.index(
  { organizationId: 1, serviceId: 1, metricName: 1, granularity: 1, bucketStart: 1, source: 1 },
  { unique: true },
);

export const MetricRollupModel =
  (mongoose.models.MetricRollup as mongoose.Model<MetricRollupDoc>) ||
  mongoose.model<MetricRollupDoc>('MetricRollup', metricRollupSchema);
