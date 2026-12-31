import mongoose, { Schema } from 'mongoose';

export interface CounterDoc {
  _id: string;
  seq: number;
}

const counterSchema = new Schema<CounterDoc>(
  {
    _id: { type: String, required: true },
    seq: { type: Number, required: true, default: 1000 },
  },
  {
    versionKey: false,
    collection: 'counters',
  },
);

export const CounterModel =
  (mongoose.models.Counter as mongoose.Model<CounterDoc>) ||
  mongoose.model<CounterDoc>('Counter', counterSchema);

export async function nextIncidentKey(organizationId: string): Promise<string> {
  const doc = await CounterModel.findOneAndUpdate(
    { _id: `incidentKey:${organizationId}` },
    { $inc: { seq: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  );
  return `INC-${doc.seq}`;
}
