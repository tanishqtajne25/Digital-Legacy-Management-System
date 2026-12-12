import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { ForbiddenError } from '../lib/errors.js';

/**
 * Enforces custom header + exact Origin check on cookie-authenticated endpoints (SEC-SESS-03).
 */
export function createRequireCsrfMiddleware(webOrigin: string): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const requestedWith = req.header('x-requested-with');
    const origin = req.header('origin');

    if (!requestedWith || requestedWith.trim().length === 0) {
      next(new ForbiddenError('Missing required X-Requested-With header'));
      return;
    }

    if (!origin || origin !== webOrigin) {
      next(new ForbiddenError('Origin mismatch'));
      return;
    }

    next();
  };
}
