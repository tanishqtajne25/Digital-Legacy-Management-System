import { PrismaClient } from '@prisma/client';
import { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { RateLimiterRedis, type RateLimiterAbstract } from 'rate-limiter-flexible';
import type { AppConfig } from './config/env.js';
import { type Clock, SystemClock } from './lib/clock.js';
import { createLogger } from './lib/logger.js';
import type { ReadinessChecker } from './modules/health/health.routes.js';

export interface AppContainer {
  readonly config: AppConfig;
  readonly logger: Logger;
  readonly clock: Clock;
  readonly prisma: PrismaClient;
  readonly redis: Redis;
  readonly globalRateLimiter: RateLimiterAbstract;
  readonly readiness: ReadinessChecker;
  close(): Promise<void>;
}

/**
 * Composition root (§10.1): the only module that instantiates Prisma, Redis, and infrastructure adapters.
 */
export function createContainer(config: AppConfig): AppContainer {
  const logger = createLogger({ level: config.LOG_LEVEL });
  const clock = new SystemClock();

  const prisma = new PrismaClient({
    datasources: {
      db: {
        url: config.DATABASE_URL,
      },
    },
  });

  const redis = new Redis(config.REDIS_URL, {
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
  });

  const globalRateLimiter = new RateLimiterRedis({
    storeClient: redis,
    keyPrefix: 'rl:global',
    points: 120,
    duration: 60,
  });

  const readiness: ReadinessChecker = {
    async checkDatabase(): Promise<void> {
      await prisma.$queryRaw`SELECT 1`;
    },
    async checkRedis(): Promise<void> {
      const pong = await redis.ping();
      if (pong !== 'PONG') {
        throw new Error('Unexpected Redis PING response');
      }
    },
  };

  return {
    config,
    logger,
    clock,
    prisma,
    redis,
    globalRateLimiter,
    readiness,
    async close(): Promise<void> {
      await prisma.$disconnect();
      await redis.quit();
    },
  };
}
