import mongoose from 'mongoose';
import { NotificationModel } from '../modules/notifications/notification.model.js';
import { appendIncidentEvent } from '../modules/incidents/incident.service.js';
import { getEnv } from '../config/env.js';
import { getLogger } from '../config/logger.js';
import { emitUserEvent } from '../sockets/index.js';
import type { NotificationJobData } from '../queues/index.js';

async function deliverEmailIfEnabled(payload: {
  title: string;
  summary: string;
  severity: string;
  recipientCount: number;
}): Promise<'skipped' | 'sent' | 'failed'> {
  const env = getEnv();
  if (env.EMAIL_PROVIDER_MODE === 'disabled') {
    return 'skipped';
  }
  if (env.EMAIL_PROVIDER_MODE === 'log') {
    getLogger().info(
      { from: env.EMAIL_PROVIDER_FROM, severity: payload.severity, title: payload.title, recipients: payload.recipientCount },
      'Email notification dispatched (log adapter)',
    );
    return 'sent';
  }
  if (env.EMAIL_PROVIDER_MODE === 'webhook' && env.EMAIL_PROVIDER_WEBHOOK_URL) {
    const res = await fetch(env.EMAIL_PROVIDER_WEBHOOK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(env.EMAIL_PROVIDER_API_KEY
          ? { Authorization: `Bearer ${env.EMAIL_PROVIDER_API_KEY}` }
          : {}),
      },
      body: JSON.stringify({
        from: env.EMAIL_PROVIDER_FROM,
        ...payload,
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      throw new Error(`Email webhook returned HTTP ${res.status}`);
    }
    return 'sent';
  }
  return 'skipped';
}

export async function processNotificationJob(data: NotificationJobData): Promise<void> {
  const logger = getLogger();
  let emailStatus: 'skipped' | 'sent' | 'failed' = 'skipped';
  let emailError: string | null = null;

  try {
    emailStatus = await deliverEmailIfEnabled({
      title: data.title,
      summary: data.summary,
      severity: data.severity,
      recipientCount: data.userIds.length,
    });
  } catch (err) {
    emailStatus = 'failed';
    emailError = err instanceof Error ? err.message : 'Email provider failed';
    logger.warn({ err: emailError, title: data.title }, 'Notification email delivery failed');
  }

  const orgObjId = new mongoose.Types.ObjectId(data.organizationId);
  for (const userId of data.userIds) {
    if (!mongoose.isValidObjectId(userId)) continue;
    const notif = await NotificationModel.create({
      organizationId: orgObjId,
      userId: new mongoose.Types.ObjectId(userId),
      type: data.type,
      severity: data.severity,
      title: data.title.slice(0, 160),
      summary: data.summary.slice(0, 500),
      resourceType: data.resourceType ?? null,
      resourceId: data.resourceId ?? null,
      deliveryStatus: 'delivered',
      emailStatus,
    });

    emitUserEvent(userId, 'notification:new', {
      notificationId: notif._id.toString(),
      type: notif.type,
      severity: notif.severity,
      title: notif.title,
      summary: notif.summary,
      resourceType: notif.resourceType,
      resourceId: notif.resourceId,
      createdAt: notif.createdAt.toISOString(),
    });
  }

  if (data.incidentId && mongoose.isValidObjectId(data.incidentId)) {
    await appendIncidentEvent({
      organizationId: data.organizationId,
      incidentId: data.incidentId,
      actorId: null,
      actorType: 'worker',
      eventType: emailStatus === 'failed' ? 'notification_failed' : 'notification_sent',
      payload: {
        recipientsCount: data.userIds.length,
        emailStatus,
        ...(emailError ? { error: emailError } : {}),
      },
    }).catch(() => undefined);
  }
}
