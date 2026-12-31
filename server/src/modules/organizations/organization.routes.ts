import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant } from '../../middleware/tenant.js';
import { requireOrgAdmin } from '../../middleware/authorize.js';
import { objectIdSchema, validate } from '../../middleware/validate.js';
import { ROLES, MEMBERSHIP_STATUSES } from '../../shared/constants.js';
import { sendCreated, sendNoContent, sendSuccess } from '../../shared/responses.js';
import {
  createOrganization,
  getOrganizationById,
  getUserOrganizations,
  updateOrganization,
} from './organization.service.js';
import {
  inviteMember,
  listMembers,
  removeMember,
  updateMember,
} from '../memberships/membership.service.js';

const createOrgSchema = z.object({
  name: z.string().min(2).max(100),
  slug: z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .min(2)
    .max(64)
    .optional(),
  isDemo: z.boolean().optional(),
});

const maintenanceWindowSchema = z.object({
  id: z.string().max(64).optional(),
  label: z.string().min(1).max(120),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
});

const updateOrgSchema = z.object({
  name: z.string().min(2).max(100).optional(),
  settings: z
    .object({
      retentionDaysHealthChecks: z.number().int().min(1).max(365).optional(),
      retentionDaysMetrics: z.number().int().min(1).max(365).optional(),
      alertQuotaPerHour: z.number().int().min(10).max(10000).optional(),
      defaultCheckIntervalSeconds: z.number().int().min(30).max(3600).optional(),
      allowedSkewSeconds: z.number().int().min(30).max(3600).optional(),
      timezone: z.string().min(1).max(64).optional(),
      sloTargetPercent: z.number().min(50).max(99.999).optional(),
      maintenanceWindows: z.array(maintenanceWindowSchema).max(50).optional(),
    })
    .optional(),
});

const orgParamsSchema = z.object({ orgId: objectIdSchema });
const memberParamsSchema = z.object({ orgId: objectIdSchema, membershipId: objectIdSchema });

const inviteMemberSchema = z.object({
  email: z.string().email().max(254),
  displayName: z.string().min(2).max(120).optional(),
  role: z.enum(ROLES),
  canViewAudit: z.boolean().optional(),
});

const updateMemberSchema = z.object({
  role: z.enum(ROLES).optional(),
  status: z.enum(MEMBERSHIP_STATUSES).optional(),
  canViewAudit: z.boolean().optional(),
});

export const organizationsRouter = Router();

organizationsRouter.use(authenticate);

organizationsRouter.get('/', async (req, res, next) => {
  try {
    const orgs = await getUserOrganizations(req.auth!.userId);
    sendSuccess(req, res, orgs);
  } catch (err) {
    next(err);
  }
});

organizationsRouter.post('/', validate({ body: createOrgSchema }), async (req, res, next) => {
  try {
    const org = await createOrganization({
      name: req.body.name,
      slug: req.body.slug,
      isDemo: req.body.isDemo,
      actorId: req.auth!.userId,
      requestId: req.requestId,
      ipAddress: req.ip ?? null,
    });
    sendCreated(req, res, org);
  } catch (err) {
    next(err);
  }
});

organizationsRouter.get(
  '/:orgId',
  validate({ params: orgParamsSchema }),
  resolveTenant('param'),
  async (req, res, next) => {
    try {
      const org = await getOrganizationById(req.tenant!.organizationId);
      sendSuccess(req, res, { ...org, currentRole: req.tenant!.role });
    } catch (err) {
      next(err);
    }
  },
);

organizationsRouter.patch(
  '/:orgId',
  validate({ params: orgParamsSchema, body: updateOrgSchema }),
  resolveTenant('param'),
  requireOrgAdmin,
  async (req, res, next) => {
    try {
      const org = await updateOrganization({
        organizationId: req.tenant!.organizationId,
        actorId: req.auth!.userId,
        actorRole: req.tenant!.role,
        requestId: req.requestId,
        ipAddress: req.ip ?? null,
        name: req.body.name,
        settings: req.body.settings,
      });
      sendSuccess(req, res, org);
    } catch (err) {
      next(err);
    }
  },
);

// Membership management — Admin lists & manages members; also allow any member to view assignable list?
// Blueprint page 12: GET /organizations/:orgId/members -> Admin or permitted manager (or let's allow SRE read-only for incident assignment).
organizationsRouter.get(
  '/:orgId/members',
  validate({ params: orgParamsSchema }),
  resolveTenant('param'),
  async (req, res, next) => {
    try {
      const members = await listMembers(req.tenant!.organizationId);
      if (req.tenant!.role === 'viewer') {
        // Redact email addresses for viewer role to follow least-privilege
        sendSuccess(
          req,
          res,
          members.map((m) => ({
            id: m.id,
            userId: m.userId,
            displayName: m.displayName,
            role: m.role,
            status: m.status,
          })),
        );
        return;
      }
      sendSuccess(req, res, members);
    } catch (err) {
      next(err);
    }
  },
);

organizationsRouter.post(
  '/:orgId/members/invite',
  validate({ params: orgParamsSchema, body: inviteMemberSchema }),
  resolveTenant('param'),
  requireOrgAdmin,
  async (req, res, next) => {
    try {
      const member = await inviteMember({
        organizationId: req.tenant!.organizationId,
        email: req.body.email,
        displayName: req.body.displayName,
        role: req.body.role,
        canViewAudit: req.body.canViewAudit,
        actorId: req.auth!.userId,
        actorRole: req.tenant!.role,
        requestId: req.requestId,
        ipAddress: req.ip ?? null,
      });
      sendCreated(req, res, member);
    } catch (err) {
      next(err);
    }
  },
);

organizationsRouter.patch(
  '/:orgId/members/:membershipId',
  validate({ params: memberParamsSchema, body: updateMemberSchema }),
  resolveTenant('param'),
  requireOrgAdmin,
  async (req, res, next) => {
    try {
      const updated = await updateMember({
        organizationId: req.tenant!.organizationId,
        membershipId: req.params.membershipId,
        role: req.body.role,
        status: req.body.status,
        canViewAudit: req.body.canViewAudit,
        actorId: req.auth!.userId,
        actorRole: req.tenant!.role,
        requestId: req.requestId,
        ipAddress: req.ip ?? null,
      });
      sendSuccess(req, res, updated);
    } catch (err) {
      next(err);
    }
  },
);

organizationsRouter.delete(
  '/:orgId/members/:membershipId',
  validate({ params: memberParamsSchema }),
  resolveTenant('param'),
  requireOrgAdmin,
  async (req, res, next) => {
    try {
      await removeMember({
        organizationId: req.tenant!.organizationId,
        membershipId: req.params.membershipId,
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
