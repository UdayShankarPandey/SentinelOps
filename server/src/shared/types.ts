import type { Role } from './constants.js';

export interface AuthContext {
  userId: string;
  email: string;
  displayName: string;
}

export interface TenantContext {
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  isDemo: boolean;
  membershipId: string;
  role: Role;
  canViewAudit: boolean;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId: string;
      auth?: AuthContext;
      tenant?: TenantContext;
      ingestion?: {
        keyId: string;
        organizationId: string;
        serviceId: string;
        scopes: string[];
      };
    }
  }
}

export {};
