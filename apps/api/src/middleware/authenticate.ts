import { ERROR_CODES } from '@legacy/shared';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Clock } from '../lib/clock.js';
import type { AuthMethodRef, JwtService } from '../lib/crypto/index.js';
import { AuthError } from '../lib/errors.js';

export interface ActiveSessionRecord {
  readonly sessionId: string;
  readonly userId: string;
  readonly userStatus: string;
  readonly email: string;
  readonly fullName: string;
  readonly roles: readonly string[];
  readonly mfaAt: Date | null;
  readonly revokedAt: Date | null;
}

export interface SessionStore {
  getActiveSession(sessionId: string): Promise<ActiveSessionRecord | null>;
  invalidateSession(sessionId: string): Promise<void>;
  invalidateUserSessions(sessionIds: readonly string[]): Promise<void>;
}

export interface AuthContext {
  readonly userId: string;
  readonly sessionId: string;
  readonly amr: readonly AuthMethodRef[];
  readonly mfaCompleted: boolean;
  readonly mfaAt: Date | null;
  readonly roles: readonly string[];
  readonly email: string;
  readonly fullName: string;
}

export interface AuthenticateDeps {
  readonly jwtService: JwtService;
  readonly sessionStore: SessionStore;
  readonly clock: Clock;
}

/**
 * Verifies Bearer access JWT, checks non-revoked session, and enforces MFA completion (SEC-SESS-01).
 */
export function createAuthenticateMiddleware(
  deps: AuthenticateDeps,
  options: { readonly allowPreMfa?: boolean | undefined } = {},
): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authHeader = req.header('authorization');
      if (!authHeader?.startsWith('Bearer ')) {
        next(new AuthError('Authentication required'));
        return;
      }

      const token = authHeader.slice('Bearer '.length).trim();
      if (!token) {
        next(new AuthError('Authentication required'));
        return;
      }

      let payload;
      try {
        payload = await deps.jwtService.verifyAccessToken(token, deps.clock.now());
      } catch {
        next(new AuthError('Invalid or expired access token'));
        return;
      }

      const session = await deps.sessionStore.getActiveSession(payload.sid);
      if (!session || session.revokedAt !== null || session.userId !== payload.sub) {
        next(new AuthError('Session has been revoked or expired'));
        return;
      }

      if (session.userStatus !== 'ACTIVE') {
        next(new AuthError('Account is not active'));
        return;
      }

      const mfaCompleted = payload.amr.includes('mfa');
      if (!options.allowPreMfa && !mfaCompleted) {
        next(new AuthError('MFA verification is required', ERROR_CODES.MFA_REQUIRED));
        return;
      }

      const authContext: AuthContext = {
        userId: session.userId,
        sessionId: session.sessionId,
        amr: payload.amr,
        mfaCompleted,
        mfaAt: session.mfaAt,
        roles: session.roles,
        email: session.email,
        fullName: session.fullName,
      };
      res.locals['auth'] = authContext;
      next();
    } catch (err: unknown) {
      next(err);
    }
  };
}

export function getAuthContext(res: Response): AuthContext {
  const auth: unknown = res.locals['auth'];
  if (!auth || typeof auth !== 'object') {
    throw new AuthError('Authentication context missing');
  }
  return auth as AuthContext;
}
