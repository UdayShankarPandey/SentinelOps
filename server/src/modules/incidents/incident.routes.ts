import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant } from '../../middleware/tenant.js';
import { requireIncidentContributor, requireOperations } from '../../middleware/authorize.js';
import { objectIdSchema, validate } from '../../middleware/validate.js';
import {
  DATA_SOURCES,
  INCIDENT_SEVERITIES,
  INCIDENT_STATUSES,
  INCIDENT_TRANSITION_TARGETS,
  POSTMORTEM_STATUSES,
} from '../../shared/constants.js';
import { sendCreated, sendSuccess } from '../../shared/responses.js';
import {
  addIncidentComment,
  assignIncident,
  buildIncidentExport,
  createManualIncident,
  getIncidentDetail,
  listIncidentEvents,
  listIncidents,
  transitionIncidentStatus,
  updateIncidentDetails,
  updateIncidentPostmortem,
} from './incident.service.js';

const listQuerySchema = z.object({
  status: z.enum(INCIDENT_STATUSES).optional(),
  severity: z.enum(INCIDENT_SEVERITIES).optional(),
  assigneeId: objectIdSchema.optional(),
  serviceId: objectIdSchema.optional(),
  source: z.enum(DATA_SOURCES).optional(),
  search: z.string().max(100).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const createBodySchema = z.object({
  title: z.string().min(3).max(200),
  description: z.string().max(4000).optional(),
  severity: z.enum(INCIDENT_SEVERITIES).default('high'),
  owningTeam: z.string().max(80).optional(),
  affectedServiceIds: z.array(objectIdSchema).max(25).optional(),
  impactSummary: z.string().max(2000).optional(),
  source: z.enum(DATA_SOURCES).optional(),
});

const updateBodySchema = z.object({
  title: z.string().min(3).max(200).optional(),
  description: z.string().max(4000).optional(),
  severity: z.enum(INCIDENT_SEVERITIES).optional(),
  owningTeam: z.string().max(80).optional(),
  impactSummary: z.string().max(2000).optional(),
  rootCauseNotes: z.string().max(4000).optional(),
  mitigationNotes: z.string().max(4000).optional(),
  resolutionSummary: z.string().max(4000).optional(),
});

const statusBodySchema = z.object({
  status: z.enum(INCIDENT_TRANSITION_TARGETS),
  reason: z.string().max(500).optional(),
  resolutionSummary: z.string().max(4000).optional(),
  rootCauseNotes: z.string().max(4000).optional(),
  mitigationNotes: z.string().max(4000).optional(),
});

const assignBodySchema = z.object({
  assigneeId: objectIdSchema.nullable(),
});

const eventBodySchema = z.object({
  message: z.string().min(1).max(2000),
});

const postmortemBodySchema = z.object({
  postmortemStatus: z.enum(POSTMORTEM_STATUSES),
  postmortem: z.object({
    summary: z.string().max(4000).optional(),
    customerImpact: z.string().max(3000).optional(),
    detection: z.string().max(2000).optional(),
    contributingFactors: z.string().max(3000).optional(),
    rootCause: z.string().max(3000).optional(),
    whatWentWell: z.string().max(3000).optional(),
    whatCouldImprove: z.string().max(3000).optional(),
    actionItems: z
      .array(
        z.object({
          id: z.string().max(64).optional(),
          title: z.string().min(2).max(240),
          ownerId: objectIdSchema.nullable().optional(),
          dueDate: z.string().datetime().nullable().optional(),
          status: z.enum(['open', 'in_progress', 'done']).default('open'),
        }),
      )
      .max(50)
      .optional(),
  }),
});

const idParamSchema = z.object({ id: objectIdSchema });

export const incidentsRouter = Router();
incidentsRouter.use(authenticate, resolveTenant('header'));

incidentsRouter.get('/', validate({ query: listQuerySchema }), async (req, res, next) => {
  try {
    const q = req.query as unknown as z.infer<typeof listQuerySchema>;
    const result = await listIncidents({
      organizationId: req.tenant!.organizationId,
      status: q.status,
      severity: q.severity,
      assigneeId: q.assigneeId,
      serviceId: q.serviceId,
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

incidentsRouter.post(
  '/',
  requireOperations,
  validate({ body: createBodySchema }),
  async (req, res, next) => {
    try {
      const inc = await createManualIncident({
        organizationId: req.tenant!.organizationId,
        actorId: req.auth!.userId,
        actorRole: req.tenant!.role,
        requestId: req.requestId,
        ...req.body,
        source: req.body.source ?? (req.tenant!.isDemo ? 'simulated' : 'live'),
      });
      sendCreated(req, res, inc);
    } catch (err) {
      next(err);
    }
  },
);

incidentsRouter.get('/:id', validate({ params: idParamSchema }), async (req, res, next) => {
  try {
    const inc = await getIncidentDetail(req.tenant!.organizationId, req.params.id);
    sendSuccess(req, res, inc);
  } catch (err) {
    next(err);
  }
});

incidentsRouter.patch(
  '/:id',
  requireIncidentContributor,
  validate({ params: idParamSchema, body: updateBodySchema }),
  async (req, res, next) => {
    try {
      const inc = await updateIncidentDetails({
        organizationId: req.tenant!.organizationId,
        incidentId: req.params.id,
        actorId: req.auth!.userId,
        actorRole: req.tenant!.role,
        requestId: req.requestId,
        patch: req.body,
      });
      sendSuccess(req, res, inc);
    } catch (err) {
      next(err);
    }
  },
);

incidentsRouter.post(
  '/:id/acknowledge',
  requireIncidentContributor,
  validate({ params: idParamSchema }),
  async (req, res, next) => {
    try {
      const inc = await transitionIncidentStatus({
        organizationId: req.tenant!.organizationId,
        incidentId: req.params.id,
        target: 'acknowledged',
        actorId: req.auth!.userId,
        actorRole: req.tenant!.role,
        requestId: req.requestId,
      });
      sendSuccess(req, res, inc);
    } catch (err) {
      next(err);
    }
  },
);

incidentsRouter.patch(
  '/:id/status',
  requireIncidentContributor,
  validate({ params: idParamSchema, body: statusBodySchema }),
  async (req, res, next) => {
    try {
      const inc = await transitionIncidentStatus({
        organizationId: req.tenant!.organizationId,
        incidentId: req.params.id,
        target: req.body.status,
        reason: req.body.reason,
        resolutionSummary: req.body.resolutionSummary,
        rootCauseNotes: req.body.rootCauseNotes,
        mitigationNotes: req.body.mitigationNotes,
        actorId: req.auth!.userId,
        actorRole: req.tenant!.role,
        requestId: req.requestId,
      });
      sendSuccess(req, res, inc);
    } catch (err) {
      next(err);
    }
  },
);

incidentsRouter.post(
  '/:id/assign',
  requireOperations,
  validate({ params: idParamSchema, body: assignBodySchema }),
  async (req, res, next) => {
    try {
      const inc = await assignIncident({
        organizationId: req.tenant!.organizationId,
        incidentId: req.params.id,
        assigneeId: req.body.assigneeId,
        actorId: req.auth!.userId,
        actorRole: req.tenant!.role,
        requestId: req.requestId,
      });
      sendSuccess(req, res, inc);
    } catch (err) {
      next(err);
    }
  },
);

incidentsRouter.get(
  '/:id/events',
  validate({
    params: idParamSchema,
    query: z.object({
      cursor: z.string().optional(),
      limit: z.coerce.number().int().min(1).max(200).optional(),
    }),
  }),
  async (req, res, next) => {
    try {
      const result = await listIncidentEvents({
        organizationId: req.tenant!.organizationId,
        incidentId: req.params.id,
        cursor: req.query.cursor as string | undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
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

incidentsRouter.post(
  '/:id/events',
  requireIncidentContributor,
  validate({ params: idParamSchema, body: eventBodySchema }),
  async (req, res, next) => {
    try {
      const ev = await addIncidentComment({
        organizationId: req.tenant!.organizationId,
        incidentId: req.params.id,
        actorId: req.auth!.userId,
        actorRole: req.tenant!.role,
        message: req.body.message,
      });
      sendCreated(req, res, ev);
    } catch (err) {
      next(err);
    }
  },
);

incidentsRouter.put(
  '/:id/postmortem',
  requireIncidentContributor,
  validate({ params: idParamSchema, body: postmortemBodySchema }),
  async (req, res, next) => {
    try {
      const inc = await updateIncidentPostmortem({
        organizationId: req.tenant!.organizationId,
        incidentId: req.params.id,
        actorId: req.auth!.userId,
        actorRole: req.tenant!.role,
        requestId: req.requestId,
        postmortemStatus: req.body.postmortemStatus,
        postmortem: req.body.postmortem,
      });
      sendSuccess(req, res, inc);
    } catch (err) {
      next(err);
    }
  },
);

incidentsRouter.get(
  '/:id/export',
  validate({
    params: idParamSchema,
    query: z.object({ format: z.enum(['markdown', 'json']).default('markdown') }),
  }),
  async (req, res, next) => {
    try {
      const format = (req.query.format as 'markdown' | 'json') ?? 'markdown';
      const exported = await buildIncidentExport({
        organizationId: req.tenant!.organizationId,
        incidentId: req.params.id,
        format,
        actorId: req.auth!.userId,
        actorRole: req.tenant!.role,
        requestId: req.requestId,
      });
      res.setHeader('Content-Type', exported.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
      res.send(exported.body);
    } catch (err) {
      next(err);
    }
  },
);
