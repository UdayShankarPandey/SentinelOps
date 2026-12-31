import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { MembershipModel } from './membership.model.js';
import { UserModel } from '../auth/user.model.js';
import { getEnv } from '../../config/env.js';
import { randomToken } from '../../shared/crypto.js';
import { conflict, notFound, validationError } from '../../shared/errors.js';
import { recordAuditLog } from '../audit/audit.service.js';
import { enforceMembershipChangeOnSockets } from '../../sockets/index.js';
import type { MembershipStatus, Role } from '../../shared/constants.js';

export async function listMembers(organizationId: string) {
  const docs = await MembershipModel.find({
    organizationId: new mongoose.Types.ObjectId(organizationId),
    status: { $ne: 'removed' },
  })
    .populate('userId', 'displayName emailNormalized status')
    .sort({ createdAt: 1 })
    .lean();

  return docs.map((m) => {
    const user = m.userId as unknown as
      | { _id: mongoose.Types.ObjectId; displayName: string; emailNormalized: string; status: string }
      | null;
    return {
      id: m._id.toString(),
      organizationId: m.organizationId.toString(),
      userId: user ? user._id.toString() : m.userId.toString(),
      displayName: user?.displayName ?? 'Unknown User',
      email: user?.emailNormalized ?? '',
      userStatus: user?.status ?? 'active',
      role: m.role,
      status: m.status,
      canViewAudit: Boolean(m.canViewAudit || m.role === 'admin'),
      joinedAt: m.joinedAt ? m.joinedAt.toISOString() : null,
      createdAt: m.createdAt.toISOString(),
    };
  });
}

export async function inviteMember(input: {
  organizationId: string;
  email: string;
  displayName?: string;
  role: Role;
  canViewAudit?: boolean;
  actorId: string;
  actorRole: string;
  requestId: string;
  ipAddress?: string | null;
}) {
  const emailNormalized = input.email.trim().toLowerCase();
  let user = await UserModel.findOne({ emailNormalized });
  let accountCreated = false;

  if (!user) {
    // Provision an invited account with an unusable random password hash until reset/signup flow
    const tempHash = await bcrypt.hash(randomToken(32), getEnv().BCRYPT_ROUNDS);
    user = await UserModel.create({
      emailNormalized,
      passwordHash: tempHash,
      displayName: (input.displayName || emailNormalized.split('@')[0]).slice(0, 120),
      status: 'active',
    });
    accountCreated = true;
  }

  const orgObjId = new mongoose.Types.ObjectId(input.organizationId);
  const existing = await MembershipModel.findOne({ organizationId: orgObjId, userId: user._id });

  if (existing && existing.status === 'active') {
    throw conflict('User is already an active member of this organization', 'MEMBER_EXISTS');
  }

  const membership = existing
    ? await MembershipModel.findOneAndUpdate(
        { _id: existing._id },
        {
          $set: {
            role: input.role,
            status: 'active',
            canViewAudit: input.role === 'admin' ? true : Boolean(input.canViewAudit),
            invitedBy: new mongoose.Types.ObjectId(input.actorId),
            joinedAt: new Date(),
          },
        },
        { new: true },
      )
    : await MembershipModel.create({
        organizationId: orgObjId,
        userId: user._id,
        role: input.role,
        status: 'active',
        canViewAudit: input.role === 'admin' ? true : Boolean(input.canViewAudit),
        invitedBy: new mongoose.Types.ObjectId(input.actorId),
        joinedAt: new Date(),
      });

  await recordAuditLog({
    organizationId: input.organizationId,
    actorId: input.actorId,
    actorRole: input.actorRole,
    action: 'member.invited',
    resourceType: 'membership',
    resourceId: membership!._id.toString(),
    metadata: { email: emailNormalized, role: input.role, accountCreated },
    requestId: input.requestId,
    ipAddress: input.ipAddress ?? null,
  });

  return {
    id: membership!._id.toString(),
    organizationId: input.organizationId,
    userId: user._id.toString(),
    displayName: user.displayName,
    email: user.emailNormalized,
    role: membership!.role,
    status: membership!.status,
    canViewAudit: membership!.canViewAudit,
    joinedAt: membership!.joinedAt ? membership!.joinedAt.toISOString() : null,
    accountCreated,
  };
}

export async function updateMember(input: {
  organizationId: string;
  membershipId: string;
  role?: Role;
  status?: MembershipStatus;
  canViewAudit?: boolean;
  actorId: string;
  actorRole: string;
  requestId: string;
  ipAddress?: string | null;
}) {
  const orgObjId = new mongoose.Types.ObjectId(input.organizationId);
  const membership = await MembershipModel.findOne({
    _id: new mongoose.Types.ObjectId(input.membershipId),
    organizationId: orgObjId,
  });

  if (!membership || membership.status === 'removed') {
    throw notFound('Membership');
  }

  // Prevent removing or demoting the last active admin of the organization
  const demotingAdmin =
    membership.role === 'admin' &&
    ((input.role !== undefined && input.role !== 'admin') ||
      (input.status !== undefined && input.status !== 'active'));
  if (demotingAdmin) {
    const adminCount = await MembershipModel.countDocuments({
      organizationId: orgObjId,
      role: 'admin',
      status: 'active',
    });
    if (adminCount <= 1) {
      throw validationError('Cannot demote or suspend the last active organization admin', [
        { field: 'role', message: 'At least one active admin is required' },
      ]);
    }
  }

  const previousRole = membership.role;
  const previousStatus = membership.status;

  if (input.role !== undefined) membership.role = input.role;
  if (input.status !== undefined) membership.status = input.status;
  if (input.canViewAudit !== undefined) {
    membership.canViewAudit = membership.role === 'admin' ? true : input.canViewAudit;
  }
  await membership.save();

  await recordAuditLog({
    organizationId: input.organizationId,
    actorId: input.actorId,
    actorRole: input.actorRole,
    action: 'member.updated',
    resourceType: 'membership',
    resourceId: membership._id.toString(),
    metadata: {
      targetUserId: membership.userId.toString(),
      previousRole,
      newRole: membership.role,
      previousStatus,
      newStatus: membership.status,
    },
    requestId: input.requestId,
    ipAddress: input.ipAddress ?? null,
  });

  // Immediately propagate access change to any live Socket.IO connections
  if (membership.status !== 'active') {
    await enforceMembershipChangeOnSockets(
      input.organizationId,
      membership.userId.toString(),
      'revoked',
    );
  } else if (previousRole !== membership.role) {
    await enforceMembershipChangeOnSockets(
      input.organizationId,
      membership.userId.toString(),
      'role_changed',
      membership.role,
    );
  }

  return {
    id: membership._id.toString(),
    organizationId: input.organizationId,
    userId: membership.userId.toString(),
    role: membership.role,
    status: membership.status,
    canViewAudit: membership.canViewAudit,
  };
}

export async function removeMember(input: {
  organizationId: string;
  membershipId: string;
  actorId: string;
  actorRole: string;
  requestId: string;
  ipAddress?: string | null;
}) {
  return updateMember({
    ...input,
    status: 'removed',
  });
}
