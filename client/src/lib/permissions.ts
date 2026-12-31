import type { Role } from '../types/api';

export function canManageOrg(role: Role | null | undefined): boolean {
  return role === 'admin';
}

export function canManageOperations(role: Role | null | undefined): boolean {
  return role === 'admin' || role === 'sre';
}

export function canViewAudit(role: Role | null | undefined, flag?: boolean): boolean {
  return role === 'admin' || Boolean(flag);
}

export function canOperateIncident(
  role: Role | null | undefined,
  userId: string | null | undefined,
  assigneeId: string | null | undefined,
): boolean {
  if (!role) return false;
  if (role === 'admin' || role === 'sre') return true;
  if (role === 'developer' && userId && assigneeId === userId) return true;
  return false;
}
