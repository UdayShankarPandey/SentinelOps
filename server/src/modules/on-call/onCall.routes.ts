import { Router } from 'express';
import { z } from 'zod';
import mongoose from 'mongoose';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant } from '../../middleware/tenant.js';
import { requireOperations } from '../../middleware/authorize.js';
import { objectIdSchema, validate } from '../../middleware/validate.js';
import { INCIDENT_SEVERITIES } from '../../shared/constants.js';
import { notFound } from '../../shared/errors.js';
import { sendCreated, sendNoContent, sendSuccess } from '../../shared/responses.js';
import { OnCallPolicyModel } from './onCallPolicy.model.js';
import { recordAuditLog } from '../audit/audit.service.js';

const stepSchema = z.object({
  order: z.number().int().min(1).max(20),
  delayMinutes: z.number().int().min(0).max(1440),
  targetUserIds: z.array(objectIdSchema).max(20).default([]),
  notifyRole: z.string().max(32).nullable().optional(),
});

const policySchema = z.object({
  name: z.string().min(2).max(140),
  description: z.string().max(500).default(''),
  team: z.string().min(1).max(80),
  escalationSteps: z.array(stepSchema).max(10).default([]),
  activeResponderIds: z.array(objectIdSchema).max(20).default([]),
  severityFilter: z.array(z.enum(INCIDENT_SEVERITIES)).default(['critical', 'high']),
  enabled: z.boolean().default(true),
});

export const onCallRouter = Router();
onCallRouter.use(authenticate, resolveTenant('header'));

function serialize(p: {
  _id: mongoose.Types.ObjectId;
  name: string;
  description: string;
  team: string;
  escalationSteps: Array<{
    order: number;
    delayMinutes: number;
    targetUserIds: mongoose.Types.ObjectId[];
    notifyRole: string | null;
  }>;
  activeResponderIds: mongoose.Types.ObjectId[];
  severityFilter: string[];
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: p._id.toString(),
    name: p.name,
    description: p.description,
    team: p.team,
    escalationSteps: p.escalationSteps.map((s) => ({
      order: s.order,
      delayMinutes: s.delayMinutes,
      targetUserIds: s.targetUserIds.map((id) => id.toString()),
      notifyRole: s.notifyRole,
    })),
    activeResponderIds: p.activeResponderIds.map((id) => id.toString()),
    severityFilter: p.severityFilter,
    enabled: p.enabled,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

onCallRouter.get('/', async (req, res, next) => {
  try {
    const docs = await OnCallPolicyModel.find({
      organizationId: new mongoose.Types.ObjectId(req.tenant!.organizationId),
    })
      .sort({ name: 1 })
      .lean();
    sendSuccess(req, res, docs.map(serialize));
  } catch (err) {
    next(err);
  }
});

onCallRouter.post(
  '/',
  requireOperations,
  validate({ body: policySchema }),
  async (req, res, next) => {
    try {
      const doc = await OnCallPolicyModel.create({
        organizationId: new mongoose.Types.ObjectId(req.tenant!.organizationId),
        name: req.body.name,
        description: req.body.description,
        team: req.body.team,
        escalationSteps: req.body.escalationSteps.map((s: z.infer<typeof stepSchema>) => ({
          order: s.order,
          delayMinutes: s.delayMinutes,
          targetUserIds: s.targetUserIds.map((id) => new mongoose.Types.ObjectId(id)),
          notifyRole: s.notifyRole ?? null,
        })),
        activeResponderIds: req.body.activeResponderIds.map(
          (id: string) => new mongoose.Types.ObjectId(id),
        ),
        severityFilter: req.body.severityFilter,
        enabled: req.body.enabled,
        createdBy: new mongoose.Types.ObjectId(req.auth!.userId),
      });
      await recordAuditLog({
        organizationId: req.tenant!.organizationId,
        actorId: req.auth!.userId,
        actorRole: req.tenant!.role,
        action: 'on_call_policy.created',
        resourceType: 'onCallPolicy',
        resourceId: doc._id.toString(),
        metadata: { name: doc.name, team: doc.team },
        requestId: req.requestId,
      });
      sendCreated(req, res, serialize(doc));
    } catch (err) {
      next(err);
    }
  },
);

onCallRouter.patch(
  '/:id',
  requireOperations,
  validate({ params: z.object({ id: objectIdSchema }), body: policySchema.partial() }),
  async (req, res, next) => {
    try {
      const doc = await OnCallPolicyModel.findOne({
        _id: new mongoose.Types.ObjectId(req.params.id),
        organizationId: new mongoose.Types.ObjectId(req.tenant!.organizationId),
      });
      if (!doc) throw notFound('On-call policy');
      if (req.body.name !== undefined) doc.name = req.body.name;
      if (req.body.description !== undefined) doc.description = req.body.description;
      if (req.body.team !== undefined) doc.team = req.body.team;
      if (req.body.severityFilter !== undefined) doc.severityFilter = req.body.severityFilter;
      if (req.body.enabled !== undefined) doc.enabled = req.body.enabled;
      if (req.body.activeResponderIds !== undefined) {
        doc.activeResponderIds = req.body.activeResponderIds.map(
          (id: string) => new mongoose.Types.ObjectId(id),
        );
      }
      if (req.body.escalationSteps !== undefined) {
        doc.escalationSteps = req.body.escalationSteps.map((s: z.infer<typeof stepSchema>) => ({
          order: s.order,
          delayMinutes: s.delayMinutes,
          targetUserIds: s.targetUserIds.map((id) => new mongoose.Types.ObjectId(id)),
          notifyRole: s.notifyRole ?? null,
        }));
      }
      await doc.save();
      sendSuccess(req, res, serialize(doc));
    } catch (err) {
      next(err);
    }
  },
);

onCallRouter.delete(
  '/:id',
  requireOperations,
  validate({ params: z.object({ id: objectIdSchema }) }),
  async (req, res, next) => {
    try {
      const deleted = await OnCallPolicyModel.findOneAndDelete({
        _id: new mongoose.Types.ObjectId(req.params.id),
        organizationId: new mongoose.Types.ObjectId(req.tenant!.organizationId),
      });
      if (!deleted) throw notFound('On-call policy');
      sendNoContent(res);
    } catch (err) {
      next(err);
    }
  },
);
