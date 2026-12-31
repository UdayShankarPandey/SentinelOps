import mongoose, { Schema, Types } from 'mongoose';

export interface NotificationDoc {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  userId: Types.ObjectId;
  type:
    | 'alert_firing'
    | 'incident_created'
    | 'incident_assigned'
    | 'incident_updated'
    | 'incident_resolved'
    | 'role_changed'
    | 'system';
  severity: string;
  title: string;
  summary: string;
  resourceType: string | null;
  resourceId: string | null;
  readAt: Date | null;
  deliveryStatus: 'delivered' | 'failed';
  emailStatus: 'skipped' | 'sent' | 'failed';
  createdAt: Date;
}

const notificationSchema = new Schema<NotificationDoc>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    type: {
      type: String,
      enum: [
        'alert_firing',
        'incident_created',
        'incident_assigned',
        'incident_updated',
        'incident_resolved',
        'role_changed',
        'system',
      ],
      required: true,
    },
    severity: { type: String, default: 'info', maxlength: 24 },
    title: { type: String, required: true, maxlength: 160 },
    summary: { type: String, required: true, maxlength: 500 },
    resourceType: { type: String, default: null, maxlength: 64 },
    resourceId: { type: String, default: null, maxlength: 128 },
    readAt: { type: Date, default: null },
    deliveryStatus: { type: String, enum: ['delivered', 'failed'], default: 'delivered' },
    emailStatus: { type: String, enum: ['skipped', 'sent', 'failed'], default: 'skipped' },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    collection: 'notifications',
  },
);

notificationSchema.index({ userId: 1, readAt: 1, createdAt: -1, _id: -1 });
notificationSchema.index({ organizationId: 1, userId: 1, createdAt: -1 });

export const NotificationModel =
  (mongoose.models.Notification as mongoose.Model<NotificationDoc>) ||
  mongoose.model<NotificationDoc>('Notification', notificationSchema);
