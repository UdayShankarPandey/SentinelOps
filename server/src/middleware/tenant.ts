import { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { forbidden, notFound, unauthorized, validationError } from '../shared/errors.js';
import { MembershipModel } from '../modules/memberships/membership.model.js';
import { OrganizationModel } from '../modules/organizations/organization.model.js';

/**
 * Resolves organization membership fresh from MongoDB on every tenant-scoped request.
 * Never trusts organizationId, role, or actorId from request bodies.
 */
export function resolveTenant(source: 'header' | 'param' = 'header') {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.auth) {
        next(unauthorized());
        return;
      }

      const rawOrgId =
        source === 'param' ? req.params.orgId : req.header('x-organization-id');

      if (!rawOrgId) {
        next(
          validationError('Organization context is required', [
            {
              field: source === 'param' ? 'orgId' : 'X-Organization-Id',
              message: 'Provide an active organization identifier',
            },
          ]),
        );
        return;
      }

      if (!mongoose.isValidObjectId(rawOrgId)) {
        next(notFound('Organization'));
        return;
      }

      const [membership, org] = await Promise.all([
        MembershipModel.findOne({
          organizationId: new mongoose.Types.ObjectId(rawOrgId),
          userId: new mongoose.Types.ObjectId(req.auth.userId),
          status: 'active',
        }).lean(),
        OrganizationModel.findById(rawOrgId).select('_id name slug settings.isDemo').lean(),
      ]);

      if (!membership || !org) {
        // Deny without confirming whether another tenant's org exists
        next(forbidden('You do not have active access to this organization'));
        return;
      }

      req.tenant = {
        organizationId: org._id.toString(),
        organizationName: org.name,
        organizationSlug: org.slug,
        isDemo: Boolean(org.settings?.isDemo),
        membershipId: membership._id.toString(),
        role: membership.role,
        canViewAudit: Boolean(membership.canViewAudit),
      };

      next();
    } catch (err) {
      next(err);
    }
  };
}
