import { createPublicKey } from 'node:crypto';
import type {
  AdminIssuersQuery,
  AdminUsersQuery,
  CreateTrustedIssuerRequest,
  UpdateAdminUserStatusRequest,
  UpdateTrustedIssuerRequest,
} from '@legacy/shared';
import { canChangeUserStatus, canModifyUserRole } from '../../authz/policies.js';
import type { AuditLogger } from '../../lib/audit/audit-logger.js';
import type { Clock } from '../../lib/clock.js';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../lib/errors.js';
import type { AuthContext, SessionStore } from '../../middleware/authenticate.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { AdminRepository, AdminUserListItem, TrustedIssuerDto } from './admin.repository.js';

function validateIssuerPublicKey(keyAlg: string, publicKeyPem: string): void {
  try {
    const key = createPublicKey(publicKeyPem);
    if (keyAlg === 'ED25519' && key.asymmetricKeyType !== 'ed25519') {
      throw new Error('Expected Ed25519 SPKI public key');
    }
    if (
      keyAlg === 'ECDSA_P256' &&
      (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1')
    ) {
      throw new Error('Expected ECDSA P-256 (prime256v1) SPKI public key');
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Invalid SPKI public key PEM';
    throw new ValidationError([{ field: 'body.publicKeyPem', message }]);
  }
}

export class AdminService {
  private readonly repo: AdminRepository;
  private readonly audit: AuditLogger;
  private readonly sessionStore: SessionStore;
  private readonly clock: Clock;

  public constructor(deps: {
    readonly repo: AdminRepository;
    readonly audit: AuditLogger;
    readonly sessionStore: SessionStore;
    readonly clock: Clock;
  }) {
    this.repo = deps.repo;
    this.audit = deps.audit;
    this.sessionStore = deps.sessionStore;
    this.clock = deps.clock;
  }

  public async listUsers(query: AdminUsersQuery): Promise<{
    readonly items: readonly AdminUserListItem[];
    readonly nextCursor?: string | undefined;
  }> {
    return this.repo.listUsers({
      status: query.status,
      q: query.q,
      limit: query.limit,
      cursor: query.cursor,
    });
  }

  public async updateUserStatus(
    auth: AuthContext,
    targetUserId: string,
    input: UpdateAdminUserStatusRequest,
    meta: RequestMeta,
  ): Promise<AdminUserListItem> {
    if (!canChangeUserStatus(auth.userId, targetUserId)) {
      throw new ForbiddenError('Admins cannot modify their own account status');
    }

    const existing = await this.repo.findUserSummaryById(targetUserId);
    if (!existing) {
      throw new NotFoundError('User not found');
    }

    const now = this.clock.now();
    const revokedIds = await this.repo.runInTransaction(async (tx) => {
      await this.repo.updateUserStatus(tx, targetUserId, input.status);
      const ids =
        input.status === 'LOCKED' || input.status === 'DISABLED'
          ? await this.repo.revokeActiveSessions(tx, targetUserId, now)
          : [];

      await this.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'admin.user_status_updated',
        entityType: 'user',
        entityId: targetUserId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { fromStatus: existing.status, toStatus: input.status },
      });

      return ids;
    });

    await this.sessionStore.invalidateUserSessions(revokedIds);
    const updated = await this.repo.findUserSummaryById(targetUserId);
    if (!updated) {
      throw new NotFoundError('User not found');
    }
    return updated;
  }

  public async grantRole(
    auth: AuthContext,
    targetUserId: string,
    role: 'VERIFIER' | 'ADMIN',
    meta: RequestMeta,
  ): Promise<AdminUserListItem> {
    const existing = await this.repo.findUserSummaryById(targetUserId);
    if (!existing) {
      throw new NotFoundError('User not found');
    }

    await this.repo.runInTransaction(async (tx) => {
      // Serialize with MfaService.disableMfa on this user so MFA cannot be deleted
      // between the check and inserting the privileged role.
      await this.repo.lockUserSecurityTx(tx, targetUserId);
      const mfaEnabled = await this.repo.hasActiveMfaTx(tx, targetUserId);
      if (!mfaEnabled) {
        throw new ConflictError(
          'Target user must enable TOTP MFA before receiving privileged roles',
        );
      }

      await this.repo.grantRole(tx, targetUserId, role);
      await this.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'admin.role.granted',
        entityType: 'user',
        entityId: targetUserId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { role },
      });
    });

    const activeSessions = await this.repo.findActiveSessionIds(targetUserId);
    await this.sessionStore.invalidateUserSessions(activeSessions);

    const updated = await this.repo.findUserSummaryById(targetUserId);
    if (!updated) {
      throw new NotFoundError('User not found');
    }
    return updated;
  }

  public async revokeRole(
    auth: AuthContext,
    targetUserId: string,
    role: 'VERIFIER' | 'ADMIN',
    meta: RequestMeta,
  ): Promise<AdminUserListItem> {
    const existing = await this.repo.findUserSummaryById(targetUserId);
    if (!existing) {
      throw new NotFoundError('User not found');
    }

    const activeAdminCount = role === 'ADMIN' ? await this.repo.countActiveAdmins() : 0;
    const policy = canModifyUserRole({
      actorUserId: auth.userId,
      targetUserId,
      role,
      operation: 'revoke',
      activeAdminCount,
    });
    if (!policy.allowed) {
      throw new ConflictError(policy.reason);
    }

    await this.repo.runInTransaction(async (tx) => {
      await this.repo.revokeRole(tx, targetUserId, role);
      await this.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'admin.role.revoked',
        entityType: 'user',
        entityId: targetUserId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { role },
      });
    });

    const activeSessions = await this.repo.findActiveSessionIds(targetUserId);
    await this.sessionStore.invalidateUserSessions(activeSessions);

    const updated = await this.repo.findUserSummaryById(targetUserId);
    if (!updated) {
      throw new NotFoundError('User not found');
    }
    return updated;
  }

  public async listIssuers(query: AdminIssuersQuery): Promise<{
    readonly items: readonly TrustedIssuerDto[];
    readonly nextCursor?: string | undefined;
  }> {
    return this.repo.listIssuers({
      isActive: query.isActive !== undefined ? query.isActive === 'true' : undefined,
      limit: query.limit,
      cursor: query.cursor,
    });
  }

  public async createIssuer(
    auth: AuthContext,
    input: CreateTrustedIssuerRequest,
    meta: RequestMeta,
  ): Promise<TrustedIssuerDto> {
    validateIssuerPublicKey(input.keyAlg, input.publicKeyPem);

    const duplicate = await this.repo.findIssuerByName(input.name);
    if (duplicate) {
      throw new ConflictError('A trusted issuer with this name already exists');
    }

    return this.repo.runInTransaction(async (tx) => {
      const created = await this.repo.createIssuer(tx, {
        name: input.name,
        keyAlg: input.keyAlg,
        publicKeyPem: input.publicKeyPem,
        isActive: input.isActive ?? true,
      });
      await this.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'admin.issuer.created',
        entityType: 'trusted_issuer',
        entityId: created.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { name: created.name, keyAlg: created.keyAlg },
      });
      return created;
    });
  }

  public async updateIssuer(
    auth: AuthContext,
    issuerId: string,
    input: UpdateTrustedIssuerRequest,
    meta: RequestMeta,
  ): Promise<TrustedIssuerDto> {
    const existing = await this.repo.findIssuerById(issuerId);
    if (!existing) {
      throw new NotFoundError('Trusted issuer not found');
    }

    const effectiveAlg = input.keyAlg ?? existing.keyAlg;
    const effectivePem = input.publicKeyPem ?? existing.publicKeyPem;
    if (input.keyAlg !== undefined || input.publicKeyPem !== undefined) {
      validateIssuerPublicKey(effectiveAlg, effectivePem);
    }

    if (input.name && input.name !== existing.name) {
      const dup = await this.repo.findIssuerByName(input.name);
      if (dup) {
        throw new ConflictError('A trusted issuer with this name already exists');
      }
    }

    return this.repo.runInTransaction(async (tx) => {
      const updated = await this.repo.updateIssuer(tx, issuerId, input);
      await this.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'admin.issuer.updated',
        entityType: 'trusted_issuer',
        entityId: issuerId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { updatedFields: Object.keys(input) },
      });
      return updated;
    });
  }
}
