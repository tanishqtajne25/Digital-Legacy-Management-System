import { ERROR_CODES } from '@legacy/shared';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Clock } from '../lib/clock.js';
import { AuthError } from '../lib/errors.js';
import { getAuthContext } from './authenticate.js';

export const STEP_UP_WINDOW_MS = 5 * 60 * 1000;

/**
 * Requires recent TOTP/step-up verification within the last 5 minutes (SEC-AUTH-07).
 */
export function createRequireStepUpMiddleware(clock: Clock): RequestHandler {
  return (_req: Request, res: Response, next: NextFunction): void => {
    const auth = getAuthContext(res);
    if (!auth.mfaCompleted || !auth.mfaAt) {
      next(new AuthError('Step-up authentication required', ERROR_CODES.STEP_UP_REQUIRED));
      return;
    }

    const elapsedMs = clock.now().getTime() - auth.mfaAt.getTime();
    if (elapsedMs < 0 || elapsedMs > STEP_UP_WINDOW_MS) {
      next(new AuthError('Step-up authentication expired', ERROR_CODES.STEP_UP_REQUIRED));
      return;
    }

    next();
  };
}
