import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant } from '../../middleware/tenant.js';
import { requireOperations } from '../../middleware/authorize.js';
import { objectIdSchema, validate } from '../../middleware/validate.js';
import {
  COMPARISON_OPERATORS,
  DETECTION_METHODS,
  ENVIRONMENTS,
  METRIC_NAMES,
  SEVERITIES,
} from '../../shared/constants.js';
import { sendCreated, sendNoContent, sendSuccess } from '../../shared/responses.js';
import {
  createAlertRule,
  deleteAlertRule,
  getAlertRuleById,
  listAlertRules,
  previewAlertRule,
  updateAlertRule,
} from './alertRule.service.js';

const ruleBodySchema = z.object({
  name: z.string().min(2).max(140),
  description: z.string().max(500).default(''),
  enabled: z.boolean().default(true),
  detectionMethod: z.enum(DETECTION_METHODS).default('static_threshold'),
  metric: z.enum(METRIC_NAMES),
  operator: z.enum(COMPARISON_OPERATORS).default('gt'),
  threshold: z.number().finite(),
  windowSeconds: z.number().int().min(30).max(86400).default(300),
  minSampleCount: z.number().int().min(1).max(500).default(3),
  windowSampleCount: z.number().int().min(1).max(100).default(5),
  samplesToTrigger: z.number().int().min(1).max(100).default(3),
  baselineConfig: z
    .object({
      zScoreThreshold: z.number().min(0.5).max(10).default(3),
      dispersionType: z.enum(['stddev', 'mad']).default('mad'),
      direction: z.enum(['above', 'below', 'both']).default('above'),
      baselineSamples: z.number().int().min(5).max(200).default(12),
    })
    .optional(),
  multiSignalConditions: z
    .array(
      z.object({
        metric: z.enum(METRIC_NAMES),
        operator: z.enum(COMPARISON_OPERATORS),
        threshold: z.number().finite(),
        minSampleCount: z.number().int().min(1).max(100).default(1),
      }),
    )
    .max(6)
    .optional(),
  multiSignalLogic: z.enum(['all', 'any']).default('all'),
  serviceIds: z.array(objectIdSchema).max(50).default([]),
  environmentScope: z.enum(ENVIRONMENTS).nullable().default(null),
  severity: z.enum(SEVERITIES).default('high'),
  cooldownSeconds: z.number().int().min(0).max(86400).default(180),
  staleAfterSeconds: z.number().int().min(60).max(86400).default(600),
  recoveryPolicy: z
    .object({
      consecutiveSuccesses: z.number().int().min(1).max(20).default(2),
      resolveOnRecovery: z.boolean().default(true),
      autoResolveAfterMinutes: z.number().int().min(1).max(10080).nullable().default(null),
    })
    .optional(),
  notificationPolicy: z
    .object({
      notifyRoles: z.array(z.enum(['admin', 'sre', 'developer', 'viewer'])).default(['admin', 'sre']),
      notifyAssignee: z.boolean().default(true),
      suppressDuringMaintenance: z.boolean().default(true),
    })
    .optional(),
});

const previewSchema = z.object({
  rule: ruleBodySchema.partial({ name: true }),
  serviceId: objectIdSchema.optional(),
  samples: z
    .array(
      z.object({
        metricName: z.enum(METRIC_NAMES),
        value: z.number().finite(),
        timestamp: z.string().datetime(),
      }),
    )
    .max(200)
    .optional(),
});

const savedPreviewSchema = z.object({
  serviceId: objectIdSchema.optional(),
  samples: previewSchema.shape.samples,
});

export const alertRulesRouter = Router();
alertRulesRouter.use(authenticate, resolveTenant('header'));

alertRulesRouter.get('/', async (req, res, next) => {
  try {
    const items = await listAlertRules(req.tenant!.organizationId);
    sendSuccess(req, res, items);
  } catch (err) {
    next(err);
  }
});

alertRulesRouter.post(
  '/preview',
  validate({ body: previewSchema }),
  async (req, res, next) => {
    try {
      const result = await previewAlertRule({
        organizationId: req.tenant!.organizationId,
        rule: req.body.rule,
        serviceId: req.body.serviceId,
        samples: req.body.samples,
      });
      sendSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  },
);

alertRulesRouter.post(
  '/:id/preview',
  validate({ params: z.object({ id: objectIdSchema }), body: savedPreviewSchema }),
  async (req, res, next) => {
    try {
      const saved = await getAlertRuleById(req.tenant!.organizationId, req.params.id);
      const result = await previewAlertRule({
        organizationId: req.tenant!.organizationId,
        rule: saved,
        serviceId: req.body.serviceId,
        samples: req.body.samples,
      });
      sendSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  },
);

alertRulesRouter.get(
  '/:id',
  validate({ params: z.object({ id: objectIdSchema }) }),
  async (req, res, next) => {
    try {
      const rule = await getAlertRuleById(req.tenant!.organizationId, req.params.id);
      sendSuccess(req, res, rule);
    } catch (err) {
      next(err);
    }
  },
);

alertRulesRouter.post(
  '/',
  requireOperations,
  validate({ body: ruleBodySchema }),
  async (req, res, next) => {
    try {
      const rule = await createAlertRule({
        organizationId: req.tenant!.organizationId,
        actorId: req.auth!.userId,
        actorRole: req.tenant!.role,
        requestId: req.requestId,
        data: req.body,
      });
      sendCreated(req, res, rule);
    } catch (err) {
      next(err);
    }
  },
);

alertRulesRouter.patch(
  '/:id',
  requireOperations,
  validate({ params: z.object({ id: objectIdSchema }), body: ruleBodySchema.partial() }),
  async (req, res, next) => {
    try {
      const rule = await updateAlertRule({
        organizationId: req.tenant!.organizationId,
        ruleId: req.params.id,
        actorId: req.auth!.userId,
        actorRole: req.tenant!.role,
        requestId: req.requestId,
        patch: req.body,
      });
      sendSuccess(req, res, rule);
    } catch (err) {
      next(err);
    }
  },
);

alertRulesRouter.delete(
  '/:id',
  requireOperations,
  validate({ params: z.object({ id: objectIdSchema }) }),
  async (req, res, next) => {
    try {
      await deleteAlertRule({
        organizationId: req.tenant!.organizationId,
        ruleId: req.params.id,
        actorId: req.auth!.userId,
        actorRole: req.tenant!.role,
        requestId: req.requestId,
      });
      sendNoContent(res);
    } catch (err) {
      next(err);
    }
  },
);
