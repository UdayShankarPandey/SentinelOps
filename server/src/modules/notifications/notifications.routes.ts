import { Router } from 'express';
import { z } from 'zod';
import mongoose from 'mongoose';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant } from '../../middleware/tenant.js';
import { objectIdSchema, validate } from '../../middleware/validate.js';
import { sendSuccess } from '../../shared/responses.js';
import { notFound } from '../../shared/errors.js';
import { NotificationModel } from './notification.model.js';

export const notificationsRouter = Router();
notificationsRouter.use(authenticate, resolveTenant('header'));

notificationsRouter.get('/', async (req, res, next) => {
  try {
    const unreadOnly = req.query.unreadOnly === 'true';
    const filter: Record<string, unknown> = {
      organizationId: new mongoose.Types.ObjectId(req.tenant!.organizationId),
      userId: new mongoose.Types.ObjectId(req.auth!.userId),
    };
    if (unreadOnly) filter.readAt = null;

    const [items, unreadCount] = await Promise.all([
      NotificationModel.find(filter).sort({ createdAt: -1 }).limit(50).lean(),
      NotificationModel.countDocuments({
        organizationId: new mongoose.Types.ObjectId(req.tenant!.organizationId),
        userId: new mongoose.Types.ObjectId(req.auth!.userId),
        readAt: null,
      }),
    ]);

    sendSuccess(
      req,
      res,
      items.map((n) => ({
        id: n._id.toString(),
        type: n.type,
        severity: n.severity,
        title: n.title,
        summary: n.summary,
        resourceType: n.resourceType,
        resourceId: n.resourceId,
        readAt: n.readAt ? n.readAt.toISOString() : null,
        deliveryStatus: n.deliveryStatus,
        emailStatus: n.emailStatus,
        createdAt: n.createdAt.toISOString(),
      })),
      200,
      { unreadCount },
    );
  } catch (err) {
    next(err);
  }
});

notificationsRouter.post(
  '/:id/read',
  validate({ params: z.object({ id: objectIdSchema }) }),
  async (req, res, next) => {
    try {
      const updated = await NotificationModel.findOneAndUpdate(
        {
          _id: new mongoose.Types.ObjectId(req.params.id),
          organizationId: new mongoose.Types.ObjectId(req.tenant!.organizationId),
          userId: new mongoose.Types.ObjectId(req.auth!.userId),
        },
        { $set: { readAt: new Date() } },
        { new: true },
      ).lean();
      if (!updated) throw notFound('Notification');
      sendSuccess(req, res, { id: updated._id.toString(), readAt: updated.readAt?.toISOString() ?? null });
    } catch (err) {
      next(err);
    }
  },
);

notificationsRouter.post('/read-all', async (req, res, next) => {
  try {
    const result = await NotificationModel.updateMany(
      {
        organizationId: new mongoose.Types.ObjectId(req.tenant!.organizationId),
        userId: new mongoose.Types.ObjectId(req.auth!.userId),
        readAt: null,
      },
      { $set: { readAt: new Date() } },
    );
    sendSuccess(req, res, { updatedCount: result.modifiedCount });
  } catch (err) {
    next(err);
  }
});
