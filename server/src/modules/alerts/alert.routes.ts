import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant } from '../../middleware/tenant.js';
import { requireOperations } from '../../middleware/authorize.js';
import { objectIdSchema, validate } from '../../middleware/validate.js';
import { ALERT_STATUSES, DATA_SOURCES, SEVERITIES } from '../../shared/constants.js';
import { sendSuccess } from '../../shared/responses.js';
import { getAlertById, listAlerts, transitionAlertStatus } from './alert.service.js';

const listQuerySchema = z.object({
  status: z.enum(ALERT_STATUSES).optional(),
  severity: z.enum(SEVERITIES).optional(),
  serviceId: objectIdSchema.optional(),
  ruleId: objectIdSchema.optional(),
  source: z.enum(DATA_SOURCES).optional(),
  search: z.string().max(100).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const actionBodySchema = z.object({
  reason: z.string().max(400).optional(),
});

export const alertsRouter = Router();
alertsRouter.use(authenticate, resolveTenant('header'));

alertsRouter.get('/', validate({ query: listQuerySchema }), async (req, res, next) => {
  try {
    const q = req.query as unknown as z.infer<typeof listQuerySchema>;
    const result = await listAlerts({
      organizationId: req.tenant!.organizationId,
      status: q.status,
      severity: q.severity,
      serviceId: q.serviceId,
      ruleId: q.ruleId,
      source: q.source,
      search: q.search,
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
});

alertsRouter.get(
  '/:id',
  validate({ params: z.object({ id: objectIdSchema }) }),
  async (req, res, next) => {
    try {
      const alert = await getAlertById(req.tenant!.organizationId, req.params.id);
      sendSuccess(req, res, alert);
    } catch (err) {
      next(err);
    }
  },
);

for (const [path, target] of [
  ['/:id/acknowledge', 'acknowledged'],
  ['/:id/resolve', 'resolved'],
  ['/:id/suppress', 'suppressed'],
] as const) {
  alertsRouter.post(
    path,
    requireOperations,
    validate({ params: z.object({ id: objectIdSchema }), body: actionBodySchema }),
    async (req, res, next) => {
      try {
        const updated = await transitionAlertStatus({
          organizationId: req.tenant!.organizationId,
          alertId: req.params.id,
          target,
          reason: req.body.reason,
          actorId: req.auth!.userId,
          actorRole: req.tenant!.role,
          requestId: req.requestId,
        });
        sendSuccess(req, res, updated);
      } catch (err) {
        next(err);
      }
    },
  );
}
