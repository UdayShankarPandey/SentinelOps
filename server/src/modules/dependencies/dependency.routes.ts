import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant } from '../../middleware/tenant.js';
import { requireOperations } from '../../middleware/authorize.js';
import { objectIdSchema, validate } from '../../middleware/validate.js';
import { RELATIONSHIP_TYPES } from '../../shared/constants.js';
import { sendCreated, sendNoContent, sendSuccess } from '../../shared/responses.js';
import {
  createDependency,
  deleteDependency,
  getDependencyGraph,
  listDependencies,
} from './dependency.service.js';

const createDepSchema = z.object({
  sourceServiceId: objectIdSchema,
  targetServiceId: objectIdSchema,
  relationshipType: z.enum(RELATIONSHIP_TYPES).default('depends_on'),
  description: z.string().max(240).optional(),
});

export const dependenciesRouter = Router();

dependenciesRouter.use(authenticate, resolveTenant('header'));

dependenciesRouter.get('/', async (req, res, next) => {
  try {
    const items = await listDependencies(req.tenant!.organizationId);
    sendSuccess(req, res, items);
  } catch (err) {
    next(err);
  }
});

dependenciesRouter.get('/graph', async (req, res, next) => {
  try {
    const graph = await getDependencyGraph(req.tenant!.organizationId);
    sendSuccess(req, res, graph);
  } catch (err) {
    next(err);
  }
});

dependenciesRouter.post(
  '/',
  requireOperations,
  validate({ body: createDepSchema }),
  async (req, res, next) => {
    try {
      const edge = await createDependency({
        organizationId: req.tenant!.organizationId,
        sourceServiceId: req.body.sourceServiceId,
        targetServiceId: req.body.targetServiceId,
        relationshipType: req.body.relationshipType,
        description: req.body.description,
        actorId: req.auth!.userId,
        actorRole: req.tenant!.role,
        requestId: req.requestId,
      });
      sendCreated(req, res, edge);
    } catch (err) {
      next(err);
    }
  },
);

dependenciesRouter.delete(
  '/:id',
  requireOperations,
  validate({ params: z.object({ id: objectIdSchema }) }),
  async (req, res, next) => {
    try {
      await deleteDependency({
        organizationId: req.tenant!.organizationId,
        dependencyId: req.params.id,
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
