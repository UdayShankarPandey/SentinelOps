import mongoose, { Schema } from 'mongoose';

export interface WorkerHeartbeatDoc {
  _id: string;
  role: string;
  queueDriver: string;
  startedAt: Date;
  lastHeartbeatAt: Date;
  activeJobs: number;
  processedCount: number;
  failedCount: number;
  meta: Record<string, unknown>;
}

const workerHeartbeatSchema = new Schema<WorkerHeartbeatDoc>(
  {
    _id: { type: String, required: true },
    role: { type: String, required: true, default: 'worker' },
    queueDriver: { type: String, required: true },
    startedAt: { type: Date, required: true },
    lastHeartbeatAt: { type: Date, required: true },
    activeJobs: { type: Number, default: 0 },
    processedCount: { type: Number, default: 0 },
    failedCount: { type: Number, default: 0 },
    meta: { type: Schema.Types.Mixed, default: {} },
  },
  {
    versionKey: false,
    collection: 'workerHeartbeats',
  },
);

export const WorkerHeartbeatModel =
  (mongoose.models.WorkerHeartbeat as mongoose.Model<WorkerHeartbeatDoc>) ||
  mongoose.model<WorkerHeartbeatDoc>('WorkerHeartbeat', workerHeartbeatSchema);
