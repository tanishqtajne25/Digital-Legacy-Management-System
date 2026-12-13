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

/**
 * Enforces separation of duties on claims (SEC-AUTHZ-04):
 * verifier must hold VERIFIER, must NOT hold ADMIN, and must not be the claim's owner or claimant.
 */
export function canActAsClaimVerifier(input: {
  readonly verifierUserId: string;
  readonly verifierEmail: string;
  readonly verifierRoles: readonly string[];
  readonly claimOwnerId: string;
  readonly contactEmail: string;
}): boolean {
  if (!input.verifierRoles.includes('VERIFIER') || input.verifierRoles.includes('ADMIN')) {
    return false;
  }
  if (input.verifierUserId === input.claimOwnerId) {
    return false;
  }
  if (input.verifierEmail.toLowerCase() === input.contactEmail.toLowerCase()) {
    return false;
  }
  return true;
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

export interface ClaimAccessFlags {
  readonly isClaimant: boolean;
  readonly isOwner: boolean;
  readonly isAdmin: boolean;
  readonly isVerifier: boolean;
  readonly canAccess: boolean;
}

/**
 * Resolves all actor relationship flags for a claim without leaking existence to outsiders.
 */
export function resolveClaimAccessFlags(input: {
  readonly actorUserId: string;
  readonly actorEmail: string;
  readonly actorEmailVerifiedAt: Date | null;
  readonly actorRoles: readonly string[];
  readonly claimOwnerId: string;
  readonly contactEmail: string;
}): ClaimAccessFlags {
  const isClaimant = isVerifiedEmailMatch(
    input.actorEmail,
    input.actorEmailVerifiedAt,
    input.contactEmail,
  );
  const isOwner = isResourceOwner(input.actorUserId, input.claimOwnerId);
  const isAdmin = input.actorRoles.includes('ADMIN');
  const isVerifier = canActAsClaimVerifier({
    verifierUserId: input.actorUserId,
    verifierEmail: input.actorEmail,
    verifierRoles: input.actorRoles,
    claimOwnerId: input.claimOwnerId,
    contactEmail: input.contactEmail,
  });

  return {
    isClaimant,
    isOwner,
    isAdmin,
    isVerifier,
    canAccess: isClaimant || isOwner || isAdmin || isVerifier,
  };
}
