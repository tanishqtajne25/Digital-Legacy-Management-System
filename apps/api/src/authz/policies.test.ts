import { describe, expect, it } from 'vitest';
import {
  canChangeUserStatus,
  canModifyUserRole,
  canRevokeSession,
  hasAnyRole,
  isVerifiedEmailMatch,
  resolveClaimAccessFlags,
} from './policies.js';

describe('authz pure policies (SEC-AUTHZ-02..04)', () => {
  it('checks role membership', () => {
    expect(hasAnyRole(['USER'], ['ADMIN'])).toBe(false);
    expect(hasAnyRole(['USER', 'ADMIN'], ['ADMIN', 'VERIFIER'])).toBe(true);
  });

  it('enforces session ownership for revocation', () => {
    expect(canRevokeSession('user-1', 'user-1')).toBe(true);
    expect(canRevokeSession('user-1', 'user-2')).toBe(false);
  });

  it('blocks self-status lock/disable and removing own ADMIN when last admin', () => {
    expect(canChangeUserStatus('admin-1', 'admin-1')).toBe(false);
    expect(canChangeUserStatus('admin-1', 'user-2')).toBe(true);

    const blocked = canModifyUserRole({
      actorUserId: 'admin-1',
      targetUserId: 'admin-1',
      role: 'ADMIN',
      operation: 'revoke',
      activeAdminCount: 1,
    });
    expect(blocked).toEqual({
      allowed: false,
      reason: 'Cannot remove your own ADMIN role when you are the last active admin',
    });

    const allowed = canModifyUserRole({
      actorUserId: 'admin-1',
      targetUserId: 'admin-1',
      role: 'ADMIN',
      operation: 'revoke',
      activeAdminCount: 2,
    });
    expect(allowed).toEqual({ allowed: true });
  });

  it('requires verified email for contact designation matching', () => {
    expect(isVerifiedEmailMatch('alice@test.example', null, 'alice@test.example')).toBe(false);
    expect(
      isVerifiedEmailMatch(
        'alice@test.example',
        new Date('2026-01-01T00:00:00Z'),
        'alice@test.example',
      ),
    ).toBe(true);
    expect(
      isVerifiedEmailMatch(
        'alice@test.example',
        new Date('2026-01-01T00:00:00Z'),
        'bob@test.example',
      ),
    ).toBe(false);
  });

  it('resolves claim access flags accurately across all roles and conflicts', () => {
    const verifiedAt = new Date('2026-01-01T00:00:00Z');
    const base = {
      claimOwnerId: 'owner-1',
      contactEmail: 'claimant@test.example',
    };

    expect(
      resolveClaimAccessFlags({
        ...base,
        actorUserId: 'claimant-1',
        actorEmail: 'CLAIMANT@test.example',
        actorEmailVerifiedAt: verifiedAt,
        actorRoles: ['USER'],
      }),
    ).toEqual({
      isClaimant: true,
      isOwner: false,
      isAdmin: false,
      isVerifier: false,
      canAccess: true,
    });

    expect(
      resolveClaimAccessFlags({
        ...base,
        actorUserId: 'claimant-1',
        actorEmail: 'claimant@test.example',
        actorEmailVerifiedAt: null,
        actorRoles: ['USER'],
      }).canAccess,
    ).toBe(false);

    expect(
      resolveClaimAccessFlags({
        ...base,
        actorUserId: 'owner-1',
        actorEmail: 'owner@test.example',
        actorEmailVerifiedAt: verifiedAt,
        actorRoles: ['USER', 'VERIFIER'],
      }),
    ).toEqual({
      isClaimant: false,
      isOwner: true,
      isAdmin: false,
      isVerifier: false,
      canAccess: true,
    });

    expect(
      resolveClaimAccessFlags({
        ...base,
        actorUserId: 'verifier-1',
        actorEmail: 'verifier@test.example',
        actorEmailVerifiedAt: verifiedAt,
        actorRoles: ['USER', 'VERIFIER'],
      }),
    ).toEqual({
      isClaimant: false,
      isOwner: false,
      isAdmin: false,
      isVerifier: true,
      canAccess: true,
    });

    expect(
      resolveClaimAccessFlags({
        ...base,
        actorUserId: 'outsider-1',
        actorEmail: 'outsider@test.example',
        actorEmailVerifiedAt: verifiedAt,
        actorRoles: ['USER'],
      }).canAccess,
    ).toBe(false);
  });
});
