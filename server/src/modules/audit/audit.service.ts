import mongoose from 'mongoose';
import { AuditLogModel } from './auditLog.model.js';
import { sanitizeForLog } from '../../config/logger.js';
import { buildCursorQuery, encodeCursor, paginateLimit } from '../../shared/pagination.js';

export interface RecordAuditInput {
  organizationId: string;
  actorId: string | null;
  actorRole: string;
  action: string;
  resourceType: string;
  resourceId: string;
  metadata?: Record<string, unknown>;
  requestId: string;
  ipAddress?: string | null;
}

export async function recordAuditLog(input: RecordAuditInput): Promise<void> {
  await AuditLogModel.create({
    organizationId: new mongoose.Types.ObjectId(input.organizationId),
    actorId: input.actorId && mongoose.isValidObjectId(input.actorId)
      ? new mongoose.Types.ObjectId(input.actorId)
      : null,
    actorRole: input.actorRole,
    action: input.action,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    metadata: input.metadata ? sanitizeForLog(input.metadata) : {},
    requestId: input.requestId || 'system',
    ipAddress: input.ipAddress ?? null,
  });
}

export interface ListAuditParams {
  organizationId: string;
  action?: string;
  resourceType?: string;
  actorId?: string;
  from?: Date;
  to?: Date;
  cursor?: string;
  limit?: number;
}

export async function listAuditLogs(params: ListAuditParams) {
  const limit = paginateLimit(params.limit, 30, 100);
  const filter: Record<string, unknown> = {
    organizationId: new mongoose.Types.ObjectId(params.organizationId),
    ...buildCursorQuery('createdAt', params.cursor, 'desc'),
  };

  if (params.action) filter.action = params.action;
  if (params.resourceType) filter.resourceType = params.resourceType;
  if (params.actorId && mongoose.isValidObjectId(params.actorId)) {
    filter.actorId = new mongoose.Types.ObjectId(params.actorId);
  }
  if (params.from || params.to) {
    const range: Record<string, Date> = {};
    if (params.from) range.$gte = params.from;
    if (params.to) range.$lte = params.to;
    filter.createdAt = range;
  }

  const docs = await AuditLogModel.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1)
    .populate('actorId', 'displayName emailNormalized')
    .lean();

  const hasMore = docs.length > limit;
  const page = hasMore ? docs.slice(0, limit) : docs;
  const nextCursor =
    hasMore && page.length > 0
      ? encodeCursor(page[page.length - 1].createdAt, page[page.length - 1]._id)
      : null;

  return {
    items: page.map((d) => {
      const actor = d.actorId as unknown as
        | { _id: mongoose.Types.ObjectId; displayName: string; emailNormalized: string }
        | null;
      return {
        id: d._id.toString(),
        organizationId: d.organizationId.toString(),
        actor: actor
          ? { id: actor._id.toString(), displayName: actor.displayName, email: actor.emailNormalized }
          : null,
        actorRole: d.actorRole,
        action: d.action,
        resourceType: d.resourceType,
        resourceId: d.resourceId,
        metadata: d.metadata ?? {},
        requestId: d.requestId,
        ipAddress: d.ipAddress,
        createdAt: d.createdAt.toISOString(),
      };
    }),
    nextCursor,
    hasMore,
  };
}
