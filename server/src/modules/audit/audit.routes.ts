import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant } from '../../middleware/tenant.js';
import { requireAuditAccess } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { sendSuccess } from '../../shared/responses.js';
import { listAuditLogs } from './audit.service.js';

const querySchema = z.object({
  action: z.string().max(120).optional(),
  resourceType: z.string().max(64).optional(),
  actorId: z.string().regex(/^[0-9a-fA-F]{24}$/).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const auditRouter = Router();

auditRouter.use(authenticate, resolveTenant('header'), requireAuditAccess);

auditRouter.get('/', validate({ query: querySchema }), async (req, res, next) => {
  try {
    const q = req.query as unknown as z.infer<typeof querySchema>;
    const result = await listAuditLogs({
      organizationId: req.tenant!.organizationId,
      action: q.action,
      resourceType: q.resourceType,
      actorId: q.actorId,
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
});
