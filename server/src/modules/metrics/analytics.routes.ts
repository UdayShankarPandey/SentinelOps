import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant } from '../../middleware/tenant.js';
import { objectIdSchema, validate } from '../../middleware/validate.js';
import { sendSuccess } from '../../shared/responses.js';
import { getOverviewSummary, getReliabilityAnalytics } from './analytics.service.js';
import { IncidentModel } from '../incidents/incident.model.js';
import mongoose from 'mongoose';

const reliabilityQuerySchema = z.object({
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  serviceId: objectIdSchema.optional(),
  source: z.enum(['all', 'live', 'simulated']).default('all'),
});

export const analyticsRouter = Router();
analyticsRouter.use(authenticate, resolveTenant('header'));

analyticsRouter.get('/overview', async (req, res, next) => {
  try {
    const summary = await getOverviewSummary(req.tenant!.organizationId);
    sendSuccess(req, res, summary);
  } catch (err) {
    next(err);
  }
});

analyticsRouter.get(
  '/reliability',
  validate({ query: reliabilityQuerySchema }),
  async (req, res, next) => {
    try {
      const q = req.query as unknown as z.infer<typeof reliabilityQuerySchema>;
      const data = await getReliabilityAnalytics({
        organizationId: req.tenant!.organizationId,
        from: q.from ? new Date(q.from) : undefined,
        to: q.to ? new Date(q.to) : undefined,
        serviceId: q.serviceId,
        source: q.source,
      });
      sendSuccess(req, res, data);
    } catch (err) {
      next(err);
    }
  },
);

analyticsRouter.get('/postmortems', async (req, res, next) => {
  try {
    const docs = await IncidentModel.find({
      organizationId: new mongoose.Types.ObjectId(req.tenant!.organizationId),
      $or: [{ status: 'resolved' }, { postmortemStatus: { $ne: 'not_started' } }],
    })
      .sort({ updatedAt: -1 })
      .populate('assigneeId', 'displayName emailNormalized')
      .lean();

    sendSuccess(
      req,
      res,
      docs.map((inc) => {
        const assignee = inc.assigneeId as unknown as
          | { _id: mongoose.Types.ObjectId; displayName: string }
          | null;
        return {
          id: inc._id.toString(),
          incidentKey: inc.incidentKey,
          title: inc.title,
          severity: inc.severity,
          status: inc.status,
          postmortemStatus: inc.postmortemStatus,
          assigneeName: assignee?.displayName ?? null,
          resolvedAt: inc.resolvedAt ? inc.resolvedAt.toISOString() : null,
          actionItemsCount: inc.postmortem?.actionItems?.length ?? 0,
          openActionItemsCount:
            inc.postmortem?.actionItems?.filter((a) => a.status !== 'done').length ?? 0,
          summary: inc.postmortem?.summary ?? '',
          rootCause: inc.postmortem?.rootCause ?? inc.rootCauseNotes ?? '',
          source: inc.source,
          updatedAt: inc.updatedAt.toISOString(),
        };
      }),
    );
  } catch (err) {
    next(err);
  }
});
