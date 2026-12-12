import type { PrismaClient } from '@prisma/client';
import type { Redis } from 'ioredis';
import type { ActiveSessionRecord, SessionStore } from '../../middleware/authenticate.js';

const SESSION_CACHE_TTL_SEC = 30;

interface CachedSessionPayload {
  readonly sessionId: string;
  readonly userId: string;
  readonly userStatus: string;
  readonly email: string;
  readonly fullName: string;
  readonly roles: readonly string[];
  readonly mfaAtIso: string | null;
  readonly revokedAtIso: string | null;
}

function sessionCacheKey(sessionId: string): string {
  return `sess:active:${sessionId}`;
}

/**
 * Redis-cached session lookup backed by PostgreSQL (SEC-SESS-01).
 */
export class RedisSessionStore implements SessionStore {
  private readonly prisma: PrismaClient;
  private readonly redis: Redis;

  public constructor(prisma: PrismaClient, redis: Redis) {
    this.prisma = prisma;
    this.redis = redis;
  }

  public async getActiveSession(sessionId: string): Promise<ActiveSessionRecord | null> {
    const cachedRaw = await this.redis.get(sessionCacheKey(sessionId));
    if (cachedRaw) {
      const parsed = JSON.parse(cachedRaw) as CachedSessionPayload;
      return {
        sessionId: parsed.sessionId,
        userId: parsed.userId,
        userStatus: parsed.userStatus,
        email: parsed.email,
        fullName: parsed.fullName,
        roles: parsed.roles,
        mfaAt: parsed.mfaAtIso ? new Date(parsed.mfaAtIso) : null,
        revokedAt: parsed.revokedAtIso ? new Date(parsed.revokedAtIso) : null,
      };
    }

    const row = await this.prisma.session.findUnique({
      where: { id: sessionId },
      select: {
        id: true,
        userId: true,
        mfaAt: true,
        revokedAt: true,
        user: {
          select: {
            status: true,
            email: true,
            fullName: true,
            userRoles: {
              select: {
                role: {
                  select: { name: true },
                },
              },
            },
          },
        },
      },
    });

    if (!row) {
      return null;
    }

    const record: ActiveSessionRecord = {
      sessionId: row.id,
      userId: row.userId,
      userStatus: row.user.status,
      email: row.user.email,
      fullName: row.user.fullName,
      roles: row.user.userRoles.map((ur) => ur.role.name),
      mfaAt: row.mfaAt,
      revokedAt: row.revokedAt,
    };

    if (row.revokedAt === null) {
      const payload: CachedSessionPayload = {
        sessionId: record.sessionId,
        userId: record.userId,
        userStatus: record.userStatus,
        email: record.email,
        fullName: record.fullName,
        roles: record.roles,
        mfaAtIso: record.mfaAt ? record.mfaAt.toISOString() : null,
        revokedAtIso: null,
      };
      await this.redis.set(
        sessionCacheKey(sessionId),
        JSON.stringify(payload),
        'EX',
        SESSION_CACHE_TTL_SEC,
      );
    }

    return record;
  }

  public async invalidateSession(sessionId: string): Promise<void> {
    await this.redis.del(sessionCacheKey(sessionId));
  }

  public async invalidateUserSessions(sessionIds: readonly string[]): Promise<void> {
    if (sessionIds.length === 0) {
      return;
    }
    await this.redis.del(...sessionIds.map(sessionCacheKey));
  }
}
