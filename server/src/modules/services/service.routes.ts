import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant } from '../../middleware/tenant.js';
import { requireOperations } from '../../middleware/authorize.js';
import { objectIdSchema, validate } from '../../middleware/validate.js';
import { ENVIRONMENTS, SERVICE_STATUSES } from '../../shared/constants.js';
import { sendCreated, sendNoContent, sendSuccess } from '../../shared/responses.js';
import {
  createService,
  deleteService,
  getServiceById,
  listHealthChecks,
  listServices,
  queueImmediateCheck,
  updateService,
} from './service.service.js';
import { getServiceImpact } from '../dependencies/dependency.service.js';
import { queryMetrics } from '../metrics/metrics.service.js';

const createServiceSchema = z.object({
  name: z.string().min(2).max(120),
  serviceKey: z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .min(2)
    .max(64)
    .optional(),
  description: z.string().max(500).optional(),
  baseUrl: z.string().url().max(512),
  healthPath: z.string().max(256).default('/health'),
  environment: z.enum(ENVIRONMENTS).default('production'),
  ownerTeam: z.string().min(1).max(80).default('platform'),
  intervalSeconds: z
    .number()
    .int()
    .min(30, 'Must be at least 30')
    .max(3600)
    .default(60),
  timeoutMs: z.number().int().min(500).max(30000).default(5000),
  expectedStatusMin: z.number().int().min(100).max(599).default(200),
  expectedStatusMax: z.number().int().min(100).max(599).default(299),
  enabled: z.boolean().default(true),
  tags: z.array(z.string().max(40)).max(12).optional(),
  failureThreshold: z.number().int().min(1).max(20).default(3),
  recoveryThreshold: z.number().int().min(1).max(20).default(2),
  sloTargetPercent: z.number().min(50).max(99.999).default(99.9),
  isSimulated: z.boolean().optional(),
});

const updateServiceSchema = createServiceSchema.partial().omit({ serviceKey: true, isSimulated: true });

const listQuerySchema = z.object({
  environment: z.enum(ENVIRONMENTS).optional(),
  status: z.enum(SERVICE_STATUSES).optional(),
  search: z.string().max(100).optional(),
  enabled: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  isSimulated: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});

const checksQuerySchema = z.object({
  status: z.enum(['up', 'degraded', 'down']).optional(),
  source: z.enum(['live', 'simulated']).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const serviceMetricsQuerySchema = z.object({
  metricName: z.string().optional(),
  source: z.enum(['all', 'live', 'ingested', 'simulated']).default('all'),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

const idParamSchema = z.object({ id: objectIdSchema });

export const servicesRouter = Router();

servicesRouter.use(authenticate, resolveTenant('header'));

servicesRouter.get('/', validate({ query: listQuerySchema }), async (req, res, next) => {
  try {
    const q = req.query as unknown as z.infer<typeof listQuerySchema>;
    const items = await listServices({
      organizationId: req.tenant!.organizationId,
      environment: q.environment,
      status: q.status,
      search: q.search,
      enabled: q.enabled,
      isSimulated: q.isSimulated,
    });
    sendSuccess(req, res, items);
  } catch (err) {
    next(err);
  }
});

servicesRouter.post(
  '/',
  requireOperations,
  validate({ body: createServiceSchema }),
  async (req, res, next) => {
    try {
      const svc = await createService({
        organizationId: req.tenant!.organizationId,
        actorId: req.auth!.userId,
        actorRole: req.tenant!.role,
        requestId: req.requestId,
        ipAddress: req.ip ?? null,
        ...req.body,
        isSimulated: req.body.isSimulated ?? req.tenant!.isDemo,
      });
      sendCreated(req, res, svc);
    } catch (err) {
      next(err);
    }
  },
);

servicesRouter.get('/:id', validate({ params: idParamSchema }), async (req, res, next) => {
  try {
    const svc = await getServiceById(req.tenant!.organizationId, req.params.id);
    sendSuccess(req, res, svc);
  } catch (err) {
    next(err);
  }
});

servicesRouter.patch(
  '/:id',
  requireOperations,
  validate({ params: idParamSchema, body: updateServiceSchema }),
  async (req, res, next) => {
    try {
      const svc = await updateService({
        organizationId: req.tenant!.organizationId,
        serviceId: req.params.id,
        actorId: req.auth!.userId,
        actorRole: req.tenant!.role,
        requestId: req.requestId,
        ipAddress: req.ip ?? null,
        patch: req.body,
      });
      sendSuccess(req, res, svc);
    } catch (err) {
      next(err);
    }
  },
);

servicesRouter.delete(
  '/:id',
  requireOperations,
  validate({ params: idParamSchema }),
  async (req, res, next) => {
    try {
      await deleteService({
        organizationId: req.tenant!.organizationId,
        serviceId: req.params.id,
        actorId: req.auth!.userId,
        actorRole: req.tenant!.role,
        requestId: req.requestId,
        ipAddress: req.ip ?? null,
      });
      sendNoContent(res);
    } catch (err) {
      next(err);
    }
  },
);

servicesRouter.post(
  '/:id/check-now',
  requireOperations,
  validate({ params: idParamSchema }),
  async (req, res, next) => {
    try {
      const result = await queueImmediateCheck({
        organizationId: req.tenant!.organizationId,
        serviceId: req.params.id,
        actorId: req.auth!.userId,
        actorRole: req.tenant!.role,
        requestId: req.requestId,
      });
      sendSuccess(req, res, result, 202);
    } catch (err) {
      next(err);
    }
  },
);

servicesRouter.get(
  '/:id/checks',
  validate({ params: idParamSchema, query: checksQuerySchema }),
  async (req, res, next) => {
    try {
      const q = req.query as unknown as z.infer<typeof checksQuerySchema>;
      const result = await listHealthChecks({
        organizationId: req.tenant!.organizationId,
        serviceId: req.params.id,
        status: q.status,
        source: q.source,
        from: q.from ? new Date(q.from) : undefined,
        to: q.to ? new Date(q.to) : undefined,
        cursor: q.cursor,
        limit: q.limit,
      });
      sendSuccess(req, res, result.items, 200, {
        nextCursor: result.nextCursor,
        hasMore: result.hasMore,
      });
    } catch (err) {
      next(err);
    }
  },
);

servicesRouter.get(
  '/:id/metrics',
  validate({ params: idParamSchema, query: serviceMetricsQuerySchema }),
  async (req, res, next) => {
    try {
      const q = req.query as unknown as z.infer<typeof serviceMetricsQuerySchema>;
      const result = await queryMetrics({
        organizationId: req.tenant!.organizationId,
        serviceId: req.params.id,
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
  },
);

servicesRouter.get('/:id/impact', validate({ params: idParamSchema }), async (req, res, next) => {
  try {
    const impact = await getServiceImpact(req.tenant!.organizationId, req.params.id);
    sendSuccess(req, res, impact);
  } catch (err) {
    next(err);
  }
});
