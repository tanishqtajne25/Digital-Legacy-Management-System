import type { RoleName } from '@legacy/shared';

/**
 * Pure RBAC + ABAC policy functions (SEC-AUTHZ-02..04).
 * No Express, Prisma, or I/O imports.
 */

export function hasAnyRole(userRoles: readonly string[], allowed: readonly RoleName[]): boolean {
  return allowed.some((role) => userRoles.includes(role));
}

export function canRevokeSession(actorUserId: string, sessionOwnerId: string): boolean {
  return actorUserId === sessionOwnerId;
}

export function isResourceOwner(actorUserId: string, resourceOwnerId: string): boolean {
  return actorUserId === resourceOwnerId;
}

export function isVerifiedEmailMatch(
  userEmail: string,
  emailVerifiedAt: Date | null,
  contactEmail: string,
): boolean {
  return emailVerifiedAt !== null && userEmail.toLowerCase() === contactEmail.toLowerCase();
}

export function canChangeUserStatus(actorUserId: string, targetUserId: string): boolean {
  return actorUserId !== targetUserId;
}

export function canModifyUserRole(input: {
  readonly actorUserId: string;
  readonly targetUserId: string;
  readonly role: 'VERIFIER' | 'ADMIN';
  readonly operation: 'grant' | 'revoke';
  readonly activeAdminCount: number;
}): { readonly allowed: true } | { readonly allowed: false; readonly reason: string } {
  if (
    input.operation === 'revoke' &&
    input.role === 'ADMIN' &&
    input.actorUserId === input.targetUserId &&
    input.activeAdminCount <= 1
  ) {
    return {
      allowed: false,
      reason: 'Cannot remove your own ADMIN role when you are the last active admin',
    };
  }

  return { allowed: true };
}
