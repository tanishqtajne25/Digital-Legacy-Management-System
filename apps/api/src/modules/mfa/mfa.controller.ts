import type { MfaEnableRequest } from '@legacy/shared';
import type { Request, Response } from 'express';
import { getAuthContext } from '../../middleware/authenticate.js';
import { getValidated } from '../../middleware/validate.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { MfaService } from './mfa.service.js';

function getRequestMeta(req: Request): RequestMeta {
  return {
    ip: req.ip ?? null,
    userAgent: req.header('user-agent') ?? null,
  };
}

export class MfaController {
  private readonly service: MfaService;

  public constructor(service: MfaService) {
    this.service = service;
  }

  public setup = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const data = await this.service.setupMfa(auth, getRequestMeta(req));
    res.status(200).json({ data });
  };

  public enable = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { body } = getValidated<MfaEnableRequest>(res);
    const data = await this.service.enableMfa(auth, body.code, getRequestMeta(req));
    res.status(200).json({ data });
  };

  public regenerateRecoveryCodes = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const data = await this.service.regenerateRecoveryCodes(auth, getRequestMeta(req));
    res.status(200).json({ data });
  };

  public disable = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const data = await this.service.disableMfa(auth, getRequestMeta(req));
    res.status(200).json({ data });
  };
}
