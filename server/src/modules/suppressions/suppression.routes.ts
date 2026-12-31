import { Router } from 'express';
import { z } from 'zod';
import mongoose from 'mongoose';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant } from '../../middleware/tenant.js';
import { requireOperations } from '../../middleware/authorize.js';
import { objectIdSchema, validate } from '../../middleware/validate.js';
import { notFound, validationError } from '../../shared/errors.js';
import { sendCreated, sendNoContent, sendSuccess } from '../../shared/responses.js';
import { SuppressionWindowModel } from './suppression.model.js';
import { recordAuditLog } from '../audit/audit.service.js';

const createSchema = z.object({
  name: z.string().min(2).max(140),
  reason: z.string().min(2).max(500),
  serviceIds: z.array(objectIdSchema).max(50).default([]),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
});

export const suppressionsRouter = Router();
suppressionsRouter.use(authenticate, resolveTenant('header'));

suppressionsRouter.get('/', async (req, res, next) => {
  try {
    const docs = await SuppressionWindowModel.find({
      organizationId: new mongoose.Types.ObjectId(req.tenant!.organizationId),
    })
      .sort({ startsAt: -1 })
      .lean();
    sendSuccess(
      req,
      res,
      docs.map((w) => ({
        id: w._id.toString(),
        name: w.name,
        reason: w.reason,
        serviceIds: w.serviceIds.map((s) => s.toString()),
        startsAt: w.startsAt.toISOString(),
        endsAt: w.endsAt.toISOString(),
        active: w.active,
        createdAt: w.createdAt.toISOString(),
      })),
    );
  } catch (err) {
    next(err);
  }
});

suppressionsRouter.post(
  '/',
  requireOperations,
  validate({ body: createSchema }),
  async (req, res, next) => {
    try {
      const startsAt = new Date(req.body.startsAt);
      const endsAt = new Date(req.body.endsAt);
      if (endsAt <= startsAt) {
        throw validationError('Suppression end must be after start', [
          { field: 'endsAt', message: 'Must be after startsAt' },
        ]);
      }
      const doc = await SuppressionWindowModel.create({
        organizationId: new mongoose.Types.ObjectId(req.tenant!.organizationId),
        name: req.body.name,
        reason: req.body.reason,
        serviceIds: req.body.serviceIds.map((id: string) => new mongoose.Types.ObjectId(id)),
        startsAt,
        endsAt,
        active: true,
        createdBy: new mongoose.Types.ObjectId(req.auth!.userId),
      });
      await recordAuditLog({
        organizationId: req.tenant!.organizationId,
        actorId: req.auth!.userId,
        actorRole: req.tenant!.role,
        action: 'suppression.created',
        resourceType: 'suppressionWindow',
        resourceId: doc._id.toString(),
        metadata: { name: doc.name, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() },
        requestId: req.requestId,
      });
      sendCreated(req, res, {
        id: doc._id.toString(),
        name: doc.name,
        reason: doc.reason,
        serviceIds: doc.serviceIds.map((s) => s.toString()),
        startsAt: doc.startsAt.toISOString(),
        endsAt: doc.endsAt.toISOString(),
        active: doc.active,
        createdAt: doc.createdAt.toISOString(),
      });
    } catch (err) {
      next(err);
    }
  },
);

suppressionsRouter.delete(
  '/:id',
  requireOperations,
  validate({ params: z.object({ id: objectIdSchema }) }),
  async (req, res, next) => {
    try {
      const deleted = await SuppressionWindowModel.findOneAndDelete({
        _id: new mongoose.Types.ObjectId(req.params.id),
        organizationId: new mongoose.Types.ObjectId(req.tenant!.organizationId),
      });
      if (!deleted) throw notFound('Suppression window');
      await recordAuditLog({
        organizationId: req.tenant!.organizationId,
        actorId: req.auth!.userId,
        actorRole: req.tenant!.role,
        action: 'suppression.deleted',
        resourceType: 'suppressionWindow',
        resourceId: req.params.id,
        metadata: { name: deleted.name },
        requestId: req.requestId,
      });
      sendNoContent(res);
    } catch (err) {
      next(err);
    }
  },
);
