import mongoose, { Schema, Types } from 'mongoose';
import { RELATIONSHIP_TYPES, type RelationshipType } from '../../shared/constants.js';

export interface ServiceDependencyDoc {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  sourceServiceId: Types.ObjectId;
  targetServiceId: Types.ObjectId;
  relationshipType: RelationshipType;
  description: string;
  createdAt: Date;
}

const dependencySchema = new Schema<ServiceDependencyDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    sourceServiceId: { type: Schema.Types.ObjectId, ref: 'Service', required: true },
    targetServiceId: { type: Schema.Types.ObjectId, ref: 'Service', required: true },
    relationshipType: {
      type: String,
      enum: RELATIONSHIP_TYPES,
      required: true,
      default: 'depends_on',
    },
    description: { type: String, default: '', maxlength: 240 },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    collection: 'serviceDependencies',
  },
);

dependencySchema.index(
  { organizationId: 1, sourceServiceId: 1, targetServiceId: 1 },
  { unique: true },
);
dependencySchema.index({ organizationId: 1, targetServiceId: 1 });

dependencySchema.pre('validate', function (next) {
  if (this.sourceServiceId && this.targetServiceId && this.sourceServiceId.equals(this.targetServiceId)) {
    return next(new Error('A service cannot depend on itself.'));
  }
  next();
});

export const ServiceDependencyModel =
  (mongoose.models.ServiceDependency as mongoose.Model<ServiceDependencyDoc>) ||
  mongoose.model<ServiceDependencyDoc>('ServiceDependency', dependencySchema);
