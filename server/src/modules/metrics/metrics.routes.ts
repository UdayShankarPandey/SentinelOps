import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate.js';
import { authenticateIngestionKey } from '../../middleware/ingestionAuth.js';
import { resolveTenant } from '../../middleware/tenant.js';
import { requireOperations } from '../../middleware/authorize.js';
import { objectIdSchema, validate } from '../../middleware/validate.js';
import { METRIC_NAMES } from '../../shared/constants.js';
import { sendCreated, sendNoContent, sendSuccess } from '../../shared/responses.js';
import {
  createIngestionKey,
  getMetricCatalogue,
  ingestMetrics,
  listIngestionKeys,
  queryMetrics,
  revokeIngestionKey,
  rotateIngestionKey,
} from './metrics.service.js';

const querySchema = z.object({
  serviceId: objectIdSchema.optional(),
  metricName: z.enum(METRIC_NAMES).optional(),
  source: z.enum(['all', 'live', 'ingested', 'simulated']).default('all'),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
});

const ingestBodySchema = z.object({
  samples: z
    .array(
      z.object({
        metricName: z.enum(METRIC_NAMES),
        value: z.number().finite(),
        unit: z.string().max(24).optional(),
        timestamp: z.string().datetime(),
        labels: z.record(z.string().max(80)).optional(),
      }),
    )
    .min(1)
    .max(200),
});

const createKeySchema = z.object({
  serviceId: objectIdSchema,
  name: z.string().min(2).max(100),
  expiresInDays: z.number().int().min(1).max(365).optional(),
});

export const metricsRouter = Router();
metricsRouter.use(authenticate, resolveTenant('header'));

metricsRouter.get('/catalogue', (req, res) => {
  sendSuccess(req, res, getMetricCatalogue());
});

metricsRouter.get('/query', validate({ query: querySchema }), async (req, res, next) => {
  try {
    const q = req.query as unknown as z.infer<typeof querySchema>;
    const result = await queryMetrics({
      organizationId: req.tenant!.organizationId,
      serviceId: q.serviceId,
      metricName: q.metricName,
      source: q.source,
      from: q.from ? new Date(q.from) : undefined,
      to: q.to ? new Date(q.to) : undefined,
      limit: q.limit,
    });
    sendSuccess(req, res, result);
  } catch (err) {
    next(err);
  }
});

// Separate scoped ingestion router (authenticated via X-Ingestion-Key, NOT user JWT)
export const ingestRouter = Router();
ingestRouter.post(
  '/metrics',
  authenticateIngestionKey,
  validate({ body: ingestBodySchema }),
  async (req, res, next) => {
    try {
      const result = await ingestMetrics({
        organizationId: req.ingestion!.organizationId,
        serviceId: req.ingestion!.serviceId,
        keyId: req.ingestion!.keyId,
        samples: req.body.samples,
      });
      sendCreated(req, res, result);
    } catch (err) {
      next(err);
    }
  },
);

export const ingestionKeysRouter = Router();
ingestionKeysRouter.use(authenticate, resolveTenant('header'), requireOperations);

ingestionKeysRouter.get('/', async (req, res, next) => {
  try {
    const keys = await listIngestionKeys(req.tenant!.organizationId);
    sendSuccess(req, res, keys);
  } catch (err) {
    next(err);
  }
});

ingestionKeysRouter.post('/', validate({ body: createKeySchema }), async (req, res, next) => {
  try {
    const key = await createIngestionKey({
      organizationId: req.tenant!.organizationId,
      serviceId: req.body.serviceId,
      name: req.body.name,
      expiresInDays: req.body.expiresInDays,
      actorId: req.auth!.userId,
      actorRole: req.tenant!.role,
      requestId: req.requestId,
    });
    sendCreated(req, res, key);
  } catch (err) {
    next(err);
  }
});

ingestionKeysRouter.post(
  '/:id/rotate',
  validate({ params: z.object({ id: objectIdSchema }) }),
  async (req, res, next) => {
    try {
      const key = await rotateIngestionKey({
        organizationId: req.tenant!.organizationId,
        keyId: req.params.id,
        actorId: req.auth!.userId,
        actorRole: req.tenant!.role,
        requestId: req.requestId,
      });
      sendSuccess(req, res, key);
    } catch (err) {
      next(err);
    }
  },
);

ingestionKeysRouter.delete(
  '/:id',
  validate({ params: z.object({ id: objectIdSchema }) }),
  async (req, res, next) => {
    try {
      await revokeIngestionKey({
        organizationId: req.tenant!.organizationId,
        keyId: req.params.id,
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
