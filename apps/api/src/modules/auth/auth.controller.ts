import type {
  ChangePasswordRequest,
  ForgotPasswordRequest,
  LoginMfaRequest,
  LoginRequest,
  RegisterRequest,
  ResetPasswordRequest,
  StepUpRequest,
  VerifyEmailRequest,
} from '@legacy/shared';
import type { CookieOptions, Request, Response } from 'express';
import { AuthError } from '../../lib/errors.js';
import { getAuthContext } from '../../middleware/authenticate.js';
import { getValidated } from '../../middleware/validate.js';
import type { AuthService, RequestMeta } from './auth.service.js';

export const REFRESH_COOKIE_NAME = '__Host-refresh';
// RFC 6265bis requires Path=/ for __Host- cookies; X-Requested-With + Origin guard /auth CSRF.
const REFRESH_COOKIE_PATH = '/';

function getRequestMeta(req: Request): RequestMeta {
  return {
    ip: req.ip ?? null,
    userAgent: req.header('user-agent') ?? null,
  };
}

function getRefreshCookieOptions(maxAgeMs: number): CookieOptions {
  return {
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
    maxAge: maxAgeMs,
  };
}

function clearRefreshCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
  };
}

export class AuthController {
  private readonly service: AuthService;
  private readonly refreshCookieMaxAgeMs: number;

  public constructor(service: AuthService, refreshTokenTtlDays: number) {
    this.service = service;
    this.refreshCookieMaxAgeMs = refreshTokenTtlDays * 24 * 60 * 60 * 1000;
  }

  public register = async (req: Request, res: Response): Promise<void> => {
    const { body } = getValidated<RegisterRequest>(res);
    const data = await this.service.register(body, getRequestMeta(req));
    res.status(202).json({ data });
  };

  public verifyEmail = async (req: Request, res: Response): Promise<void> => {
    const { body } = getValidated<VerifyEmailRequest>(res);
    const data = await this.service.verifyEmail(body.token, getRequestMeta(req));
    res.status(200).json({ data });
  };

  public login = async (req: Request, res: Response): Promise<void> => {
    const { body } = getValidated<LoginRequest>(res);
    const result = await this.service.login(body, getRequestMeta(req));
    if (result.mfaRequired) {
      res.status(200).json({ data: { mfaRequired: true, mfaToken: result.mfaToken } });
      return;
    }

    res.cookie(
      REFRESH_COOKIE_NAME,
      result.refreshTokenRaw,
      getRefreshCookieOptions(this.refreshCookieMaxAgeMs),
    );
    res.status(200).json({
      data: {
        mfaRequired: false,
        mfaSetupRequired: true,
        accessToken: result.accessToken,
      },
    });
  };

  public loginMfa = async (req: Request, res: Response): Promise<void> => {
    const { body } = getValidated<LoginMfaRequest>(res);
    const result = await this.service.loginMfa(body, getRequestMeta(req));
    res.cookie(
      REFRESH_COOKIE_NAME,
      result.refreshTokenRaw,
      getRefreshCookieOptions(this.refreshCookieMaxAgeMs),
    );
    res.status(200).json({ data: { accessToken: result.accessToken } });
  };

  public refresh = async (req: Request, res: Response): Promise<void> => {
    const cookies =
      req.cookies && typeof req.cookies === 'object'
        ? new Map(Object.entries(req.cookies as Record<string, unknown>))
        : null;
    const rawToken = cookies?.get(REFRESH_COOKIE_NAME);
    if (typeof rawToken !== 'string' || rawToken.length === 0) {
      throw new AuthError('Refresh cookie missing');
    }

    const result = await this.service.refresh(rawToken, getRequestMeta(req));
    res.cookie(
      REFRESH_COOKIE_NAME,
      result.refreshTokenRaw,
      getRefreshCookieOptions(this.refreshCookieMaxAgeMs),
    );
    res.status(200).json({ data: { accessToken: result.accessToken } });
  };

  public logout = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    await this.service.logout(auth, getRequestMeta(req));
    res.clearCookie(REFRESH_COOKIE_NAME, clearRefreshCookieOptions());
    res.status(204).send();
  };

  public logoutAll = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    await this.service.logoutAll(auth, getRequestMeta(req));
    res.clearCookie(REFRESH_COOKIE_NAME, clearRefreshCookieOptions());
    res.status(204).send();
  };

  public forgotPassword = async (req: Request, res: Response): Promise<void> => {
    const { body } = getValidated<ForgotPasswordRequest>(res);
    const data = await this.service.forgotPassword(body.email, getRequestMeta(req));
    res.status(202).json({ data });
  };

  public resetPassword = async (req: Request, res: Response): Promise<void> => {
    const { body } = getValidated<ResetPasswordRequest>(res);
    const data = await this.service.resetPassword(body, getRequestMeta(req));
    res.status(200).json({ data });
  };

  public changePassword = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { body } = getValidated<ChangePasswordRequest>(res);
    const data = await this.service.changePassword(auth, body, getRequestMeta(req));
    res.status(200).json({ data });
  };

  public stepUp = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { body } = getValidated<StepUpRequest>(res);
    const data = await this.service.stepUp(auth, body, getRequestMeta(req));
    res.status(200).json({ data });
  };
}
