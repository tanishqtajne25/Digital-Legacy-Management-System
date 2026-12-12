import { ERROR_CODES, type PaginationQuery, type UpdateMeRequest } from '@legacy/shared';
import { canRevokeSession } from '../../authz/policies.js';
import type { AuditLogger } from '../../lib/audit/audit-logger.js';
import type { Clock } from '../../lib/clock.js';
import { AuthError, NotFoundError } from '../../lib/errors.js';
import type { AuthContext, SessionStore } from '../../middleware/authenticate.js';
import { STEP_UP_WINDOW_MS } from '../../middleware/require-step-up.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { UserProfileRecord, UsersRepository } from './users.repository.js';

export interface UsersServiceDeps {
  readonly repo: UsersRepository;
  readonly audit: AuditLogger;
  readonly sessionStore: SessionStore;
  readonly clock: Clock;
}

export class UsersService {
  private readonly deps: UsersServiceDeps;

  public constructor(deps: UsersServiceDeps) {
    this.deps = deps;
  }

  public async getProfile(userId: string): Promise<UserProfileRecord> {
    const profile = await this.deps.repo.findProfileById(userId);
    if (!profile) {
      throw new NotFoundError('User profile not found');
    }
    return profile;
  }

  public async updateProfile(
    auth: AuthContext,
    input: UpdateMeRequest,
    meta: RequestMeta,
  ): Promise<UserProfileRecord> {
    const now = this.deps.clock.now();

    if (input.waitingPeriodDays !== undefined) {
      const mfaAt = auth.mfaAt;
      if (!mfaAt || now.getTime() - mfaAt.getTime() > STEP_UP_WINDOW_MS) {
        throw new AuthError(
          'Step-up authentication is required to change waiting period',
          ERROR_CODES.STEP_UP_REQUIRED,
        );
      }
    }

    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.repo.updateProfile(tx, auth.userId, input);
      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'user.profile_updated',
        entityType: 'user',
        entityId: auth.userId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: {
          updatedFields: Object.keys(input),
        },
      });
    });

    await this.deps.sessionStore.invalidateSession(auth.sessionId);
    return this.getProfile(auth.userId);
  }

  public async listSessions(
    auth: AuthContext,
    query: PaginationQuery,
  ): Promise<{
    readonly items: readonly {
      readonly id: string;
      readonly userAgent: string | null;
      readonly ip: string | null;
      readonly mfaAt: Date | null;
      readonly createdAt: Date;
      readonly isCurrent: boolean;
    }[];
    readonly nextCursor?: string | undefined;
  }> {
    const rows = await this.deps.repo.listActiveSessions(auth.userId, query.limit, query.cursor);
    const hasMore = rows.length > query.limit;
    const slice = hasMore ? rows.slice(0, query.limit) : rows;
    const nextCursor = hasMore ? slice.at(-1)?.id : undefined;

    return {
      items: slice.map((s) => ({
        id: s.id,
        userAgent: s.userAgent,
        ip: s.ip,
        mfaAt: s.mfaAt,
        createdAt: s.createdAt,
        isCurrent: s.id === auth.sessionId,
      })),
      nextCursor,
    };
  }

  public async revokeSession(
    auth: AuthContext,
    sessionId: string,
    meta: RequestMeta,
  ): Promise<void> {
    const session = await this.deps.repo.findSessionOwner(sessionId);
    if (!session || !canRevokeSession(auth.userId, session.userId) || session.revokedAt !== null) {
      throw new NotFoundError('Session not found');
    }

    const now = this.deps.clock.now();
    await this.deps.repo.runInTransaction(async (tx) => {
      await this.deps.repo.revokeSession(tx, sessionId, now);
      await this.deps.audit.record(tx, {
        actorUserId: auth.userId,
        action: 'session.revoked',
        entityType: 'session',
        entityId: sessionId,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    });

    await this.deps.sessionStore.invalidateSession(sessionId);
  }
}
