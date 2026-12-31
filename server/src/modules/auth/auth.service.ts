import bcrypt from 'bcryptjs';
import jwt, { type SignOptions } from 'jsonwebtoken';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { getEnv } from '../../config/env.js';
import { UserModel } from './user.model.js';
import { RefreshSessionModel } from './refreshSession.model.js';
import { MembershipModel } from '../memberships/membership.model.js';
import { OrganizationModel } from '../organizations/organization.model.js';
import { conflict, unauthorized, validationError } from '../../shared/errors.js';
import { randomToken, sha256Hex } from '../../shared/crypto.js';
import { recordAuditLog } from '../audit/audit.service.js';

export interface IssuedSession {
  accessToken: string;
  refreshToken: string;
  csrfToken: string;
  expiresInSeconds: number;
  user: {
    id: string;
    email: string;
    displayName: string;
    status: string;
    createdAt: string;
  };
  organizations: Array<{
    organizationId: string;
    name: string;
    slug: string;
    role: string;
    canViewAudit: boolean;
    isDemo: boolean;
  }>;
}

function parseTtlToSeconds(ttl: string): number {
  const m = /^(\d+)([smhd])$/.exec(ttl.trim());
  if (!m) return 900;
  const n = Number.parseInt(m[1], 10);
  switch (m[2]) {
    case 's':
      return n;
    case 'm':
      return n * 60;
    case 'h':
      return n * 3600;
    case 'd':
      return n * 86400;
    default:
      return 900;
  }
}

export function signAccessToken(user: { _id: mongoose.Types.ObjectId; emailNormalized: string; displayName: string }): {
  token: string;
  expiresInSeconds: number;
} {
  const env = getEnv();
  const options: SignOptions = {
    algorithm: 'HS256',
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
    expiresIn: env.ACCESS_TOKEN_TTL as SignOptions['expiresIn'],
    subject: user._id.toString(),
  };
  const token = jwt.sign(
    {
      email: user.emailNormalized,
      name: user.displayName,
      typ: 'access',
    },
    env.ACCESS_TOKEN_SECRET,
    options,
  );
  return { token, expiresInSeconds: parseTtlToSeconds(env.ACCESS_TOKEN_TTL) };
}

export async function getUserOrganizations(userId: string) {
  const memberships = await MembershipModel.find({
    userId: new mongoose.Types.ObjectId(userId),
    status: 'active',
  }).lean();

  if (memberships.length === 0) return [];
  const orgIds = memberships.map((m) => m.organizationId);
  const orgs = await OrganizationModel.find({ _id: { $in: orgIds } })
    .select('_id name slug settings.isDemo')
    .lean();
  const orgMap = new Map(orgs.map((o) => [o._id.toString(), o]));

  return memberships
    .map((m) => {
      const org = orgMap.get(m.organizationId.toString());
      if (!org) return null;
      return {
        organizationId: org._id.toString(),
        name: org.name,
        slug: org.slug,
        role: m.role,
        canViewAudit: Boolean(m.canViewAudit),
        isDemo: Boolean(org.settings?.isDemo),
      };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);
}

async function createRefreshSession(
  userId: mongoose.Types.ObjectId,
  meta: { deviceInfo?: string | null; ipAddress?: string | null; familyId?: string },
): Promise<string> {
  const env = getEnv();
  const refreshToken = randomToken(48);
  const tokenHash = sha256Hex(refreshToken);
  const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

  await RefreshSessionModel.create({
    userId,
    tokenHash,
    familyId: meta.familyId ?? crypto.randomUUID(),
    replacedByHash: null,
    expiresAt,
    revokedAt: null,
    revokedReason: null,
    deviceInfo: meta.deviceInfo?.slice(0, 256) ?? null,
    ipAddress: meta.ipAddress?.slice(0, 64) ?? null,
  });

  return refreshToken;
}

export async function registerUser(input: {
  email: string;
  password: string;
  displayName: string;
  deviceInfo?: string | null;
  ipAddress?: string | null;
}): Promise<IssuedSession> {
  const env = getEnv();
  const emailNormalized = input.email.trim().toLowerCase();

  const existing = await UserModel.findOne({ emailNormalized }).select('_id').lean();
  if (existing) {
    throw conflict('An account with that email already exists', 'EMAIL_EXISTS');
  }

  const passwordHash = await bcrypt.hash(input.password, env.BCRYPT_ROUNDS);
  const user = await UserModel.create({
    emailNormalized,
    passwordHash,
    displayName: input.displayName.trim(),
    status: 'active',
  });

  const { token: accessToken, expiresInSeconds } = signAccessToken(user);
  const refreshToken = await createRefreshSession(user._id, {
    deviceInfo: input.deviceInfo,
    ipAddress: input.ipAddress,
  });
  const organizations = await getUserOrganizations(user._id.toString());

  return {
    accessToken,
    refreshToken,
    csrfToken: randomToken(24),
    expiresInSeconds,
    user: {
      id: user._id.toString(),
      email: user.emailNormalized,
      displayName: user.displayName,
      status: user.status,
      createdAt: user.createdAt.toISOString(),
    },
    organizations,
  };
}

export async function loginUser(input: {
  email: string;
  password: string;
  deviceInfo?: string | null;
  ipAddress?: string | null;
}): Promise<IssuedSession> {
  const emailNormalized = input.email.trim().toLowerCase();
  const user = await UserModel.findOne({ emailNormalized }).select('+passwordHash');

  // Generic failure message prevents account enumeration
  if (!user || user.status !== 'active') {
    // Timing equalization dummy compare
    await bcrypt.compare(input.password, '$2a$10$CwTycUXWue0Thq9StjUM0uJ8u1q7o9s9i4rH1E4iK2H9dY6u5qK4a');
    throw unauthorized('Invalid email or password');
  }

  const matches = await bcrypt.compare(input.password, user.passwordHash);
  if (!matches) {
    throw unauthorized('Invalid email or password');
  }

  const { token: accessToken, expiresInSeconds } = signAccessToken(user);
  const refreshToken = await createRefreshSession(user._id, {
    deviceInfo: input.deviceInfo,
    ipAddress: input.ipAddress,
  });
  const organizations = await getUserOrganizations(user._id.toString());

  return {
    accessToken,
    refreshToken,
    csrfToken: randomToken(24),
    expiresInSeconds,
    user: {
      id: user._id.toString(),
      email: user.emailNormalized,
      displayName: user.displayName,
      status: user.status,
      createdAt: user.createdAt.toISOString(),
    },
    organizations,
  };
}

export async function rotateRefreshSession(input: {
  refreshToken: string;
  deviceInfo?: string | null;
  ipAddress?: string | null;
  requestId: string;
}): Promise<IssuedSession> {
  if (!input.refreshToken) {
    throw unauthorized('Missing refresh session');
  }

  const tokenHash = sha256Hex(input.refreshToken);
  const session = await RefreshSessionModel.findOne({ tokenHash });

  if (!session) {
    throw unauthorized('Invalid refresh session');
  }

  // Reuse detection: if an already-revoked or already-rotated token is presented,
  // revoke the entire session family to neutralize stolen refresh tokens!
  if (session.revokedAt || session.replacedByHash) {
    await RefreshSessionModel.updateMany(
      { userId: session.userId, familyId: session.familyId, revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: 'refresh_token_reuse_detected' } },
    );

    const userOrgs = await getUserOrganizations(session.userId.toString());
    if (userOrgs[0]) {
      await recordAuditLog({
        organizationId: userOrgs[0].organizationId,
        actorId: session.userId.toString(),
        actorRole: userOrgs[0].role,
        action: 'auth.refresh_reuse_detected',
        resourceType: 'refreshSession',
        resourceId: session._id.toString(),
        metadata: { familyId: session.familyId },
        requestId: input.requestId,
        ipAddress: input.ipAddress ?? null,
      }).catch(() => undefined);
    }

    throw unauthorized('Refresh session revoked due to detected token reuse');
  }

  if (session.expiresAt.getTime() < Date.now()) {
    session.revokedAt = new Date();
    session.revokedReason = 'expired';
    await session.save();
    throw unauthorized('Refresh session expired');
  }

  const user = await UserModel.findById(session.userId);
  if (!user || user.status !== 'active') {
    throw unauthorized('Account is unavailable or disabled');
  }

  const newRefreshToken = randomToken(48);
  const newHash = sha256Hex(newRefreshToken);
  const env = getEnv();
  const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

  // Atomic rotation: only revoke if still unrevoked (guards against parallel refresh races)
  const rotated = await RefreshSessionModel.findOneAndUpdate(
    { _id: session._id, revokedAt: null, replacedByHash: null },
    {
      $set: {
        revokedAt: new Date(),
        revokedReason: 'rotated',
        replacedByHash: newHash,
      },
    },
    { new: true },
  );

  if (!rotated) {
    throw unauthorized('Refresh session already rotated');
  }

  await RefreshSessionModel.create({
    userId: user._id,
    tokenHash: newHash,
    familyId: session.familyId,
    replacedByHash: null,
    expiresAt,
    revokedAt: null,
    revokedReason: null,
    deviceInfo: input.deviceInfo?.slice(0, 256) ?? session.deviceInfo,
    ipAddress: input.ipAddress?.slice(0, 64) ?? session.ipAddress,
  });

  const { token: accessToken, expiresInSeconds } = signAccessToken(user);
  const organizations = await getUserOrganizations(user._id.toString());

  return {
    accessToken,
    refreshToken: newRefreshToken,
    csrfToken: randomToken(24),
    expiresInSeconds,
    user: {
      id: user._id.toString(),
      email: user.emailNormalized,
      displayName: user.displayName,
      status: user.status,
      createdAt: user.createdAt.toISOString(),
    },
    organizations,
  };
}

export async function revokeRefreshSession(refreshToken: string | undefined): Promise<void> {
  if (!refreshToken) return;
  const tokenHash = sha256Hex(refreshToken);
  await RefreshSessionModel.updateOne(
    { tokenHash, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: 'logout' } },
  );
}

export async function revokeAllUserSessions(userId: string, reason = 'logout_all'): Promise<void> {
  await RefreshSessionModel.updateMany(
    { userId: new mongoose.Types.ObjectId(userId), revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: reason } },
  );
}

export async function changePassword(input: {
  userId: string;
  currentPassword: string;
  newPassword: string;
}): Promise<void> {
  if (input.currentPassword === input.newPassword) {
    throw validationError('New password must differ from current password', [
      { field: 'newPassword', message: 'Choose a different password' },
    ]);
  }
  const user = await UserModel.findById(input.userId).select('+passwordHash');
  if (!user) throw unauthorized();
  const valid = await bcrypt.compare(input.currentPassword, user.passwordHash);
  if (!valid) {
    throw unauthorized('Current password is incorrect');
  }
  user.passwordHash = await bcrypt.hash(input.newPassword, getEnv().BCRYPT_ROUNDS);
  await user.save();
  await revokeAllUserSessions(input.userId, 'password_changed');
}
