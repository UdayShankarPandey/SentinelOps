import mongoose from 'mongoose';
import crypto from 'node:crypto';
import { OrganizationModel, type OrganizationSettings } from './organization.model.js';
import { MembershipModel } from '../memberships/membership.model.js';
import { getUserOrganizations } from '../auth/auth.service.js';
import { conflict, notFound, validationError } from '../../shared/errors.js';
import { slugify } from '../../shared/crypto.js';
import { recordAuditLog } from '../audit/audit.service.js';

export function serializeOrg(org: {
  _id: mongoose.Types.ObjectId;
  name: string;
  slug: string;
  createdBy: mongoose.Types.ObjectId;
  settings: OrganizationSettings;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: org._id.toString(),
    name: org.name,
    slug: org.slug,
    createdBy: org.createdBy.toString(),
    settings: {
      ...org.settings,
      maintenanceWindows: (org.settings.maintenanceWindows ?? []).map((w) => ({
        id: w.id,
        label: w.label,
        startsAt: new Date(w.startsAt).toISOString(),
        endsAt: new Date(w.endsAt).toISOString(),
      })),
    },
    createdAt: org.createdAt.toISOString(),
    updatedAt: org.updatedAt.toISOString(),
  };
}

export async function createOrganization(input: {
  name: string;
  slug?: string;
  isDemo?: boolean;
  actorId: string;
  requestId: string;
  ipAddress?: string | null;
}) {
  const normalizedSlug = slugify(input.slug || input.name);
  if (!normalizedSlug || normalizedSlug.length < 2) {
    throw validationError('Invalid organization slug', [
      { field: 'slug', message: 'Slug must contain at least 2 alphanumeric characters' },
    ]);
  }

  const existing = await OrganizationModel.findOne({ slug: normalizedSlug }).select('_id').lean();
  if (existing) {
    throw conflict('An organization with this slug already exists', 'SLUG_EXISTS');
  }

  const actorObjId = new mongoose.Types.ObjectId(input.actorId);
  const org = await OrganizationModel.create({
    name: input.name.trim(),
    slug: normalizedSlug,
    createdBy: actorObjId,
    settings: {
      isDemo: Boolean(input.isDemo),
    },
  });

  await MembershipModel.create({
    organizationId: org._id,
    userId: actorObjId,
    role: 'admin',
    status: 'active',
    canViewAudit: true,
    invitedBy: actorObjId,
    joinedAt: new Date(),
  });

  await recordAuditLog({
    organizationId: org._id.toString(),
    actorId: input.actorId,
    actorRole: 'admin',
    action: 'organization.created',
    resourceType: 'organization',
    resourceId: org._id.toString(),
    metadata: { name: org.name, slug: org.slug, isDemo: Boolean(input.isDemo) },
    requestId: input.requestId,
    ipAddress: input.ipAddress ?? null,
  });

  return serializeOrg(org);
}

export async function getOrganizationById(organizationId: string) {
  const org = await OrganizationModel.findById(organizationId).lean();
  if (!org) throw notFound('Organization');
  return serializeOrg(org);
}

export async function updateOrganization(input: {
  organizationId: string;
  actorId: string;
  actorRole: string;
  requestId: string;
  ipAddress?: string | null;
  name?: string;
  settings?: Partial<{
    retentionDaysHealthChecks: number;
    retentionDaysMetrics: number;
    alertQuotaPerHour: number;
    defaultCheckIntervalSeconds: number;
    allowedSkewSeconds: number;
    timezone: string;
    sloTargetPercent: number;
    maintenanceWindows: Array<{ id?: string; label: string; startsAt: string; endsAt: string }>;
  }>;
}) {
  const org = await OrganizationModel.findById(input.organizationId);
  if (!org) throw notFound('Organization');

  if (input.name !== undefined) org.name = input.name.trim();
  if (input.settings) {
    const s = input.settings;
    if (s.retentionDaysHealthChecks !== undefined) {
      org.settings.retentionDaysHealthChecks = s.retentionDaysHealthChecks;
    }
    if (s.retentionDaysMetrics !== undefined) {
      org.settings.retentionDaysMetrics = s.retentionDaysMetrics;
    }
    if (s.alertQuotaPerHour !== undefined) org.settings.alertQuotaPerHour = s.alertQuotaPerHour;
    if (s.defaultCheckIntervalSeconds !== undefined) {
      org.settings.defaultCheckIntervalSeconds = s.defaultCheckIntervalSeconds;
    }
    if (s.allowedSkewSeconds !== undefined) org.settings.allowedSkewSeconds = s.allowedSkewSeconds;
    if (s.timezone !== undefined) org.settings.timezone = s.timezone;
    if (s.sloTargetPercent !== undefined) org.settings.sloTargetPercent = s.sloTargetPercent;
    if (s.maintenanceWindows !== undefined) {
      org.settings.maintenanceWindows = s.maintenanceWindows.map((mw) => {
        const startsAt = new Date(mw.startsAt);
        const endsAt = new Date(mw.endsAt);
        if (endsAt <= startsAt) {
          throw validationError('Maintenance window end must be after start', [
            { field: 'settings.maintenanceWindows', message: `"${mw.label}" ends before it starts` },
          ]);
        }
        return {
          id: mw.id || `mw_${crypto.randomUUID().slice(0, 8)}`,
          label: mw.label,
          startsAt,
          endsAt,
        };
      });
    }
  }

  await org.save();

  await recordAuditLog({
    organizationId: input.organizationId,
    actorId: input.actorId,
    actorRole: input.actorRole,
    action: 'organization.updated',
    resourceType: 'organization',
    resourceId: input.organizationId,
    metadata: {
      updatedFields: Object.keys({
        ...(input.name ? { name: true } : {}),
        ...(input.settings ?? {}),
      }),
    },
    requestId: input.requestId,
    ipAddress: input.ipAddress ?? null,
  });

  return serializeOrg(org);
}

export { getUserOrganizations };
