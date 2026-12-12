import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { RateLimiterRes, type RateLimiterAbstract } from 'rate-limiter-flexible';
import { RateLimitError } from '../lib/errors.js';

export interface RateLimitMiddlewareOptions {
  readonly limiter: RateLimiterAbstract;
  readonly keyGenerator?: ((req: Request) => string) | undefined;
}

function defaultIpKey(req: Request): string {
  return req.ip ?? 'unknown';
}

/**
 * Enforces Redis-backed (or configured) rate limits and returns 429 with Retry-After (SEC-RATE-01..02).
 */
export function createRateLimitMiddleware(options: RateLimitMiddlewareOptions): RequestHandler {
  const getKey = options.keyGenerator ?? defaultIpKey;

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      await options.limiter.consume(getKey(req));
      next();
    } catch (err: unknown) {
      if (err instanceof RateLimiterRes) {
        const retryAfterSec = Math.max(1, Math.ceil(err.msBeforeNext / 1000));
        res.setHeader('Retry-After', String(retryAfterSec));
        next(new RateLimitError(retryAfterSec));
        return;
      }
      next(err);
    }
  };
}
