import { NextFunction, Request, Response } from 'express';
import {
  canViewAuditLogs,
  type Role,
} from '../shared/constants.js';
import { forbidden, unauthorized } from '../shared/errors.js';

export function requireRole(...allowedRoles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth || !req.tenant) {
      next(unauthorized());
      return;
    }
    if (!allowedRoles.includes(req.tenant.role)) {
      next(
        forbidden(
          `Role "${req.tenant.role}" is not permitted to perform this action`,
        ),
      );
      return;
    }
    next();
  };
}

export const requireOrgAdmin = requireRole('admin');
export const requireOperations = requireRole('admin', 'sre');
export const requireIncidentContributor = requireRole('admin', 'sre', 'developer');

export function requireAuditAccess(req: Request, _res: Response, next: NextFunction): void {
  if (!req.auth || !req.tenant) {
    next(unauthorized());
    return;
  }
  if (!canViewAuditLogs(req.tenant.role, req.tenant.canViewAudit)) {
    next(forbidden('Audit log access requires organization admin or auditor permission'));
    return;
  }
  next();
}
