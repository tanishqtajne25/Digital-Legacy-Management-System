import type {
  AdminIssuersQuery,
  AdminUsersQuery,
  CreateTrustedIssuerRequest,
  UpdateAdminUserStatusRequest,
  UpdateTrustedIssuerRequest,
} from '@legacy/shared';
import type { Request, Response } from 'express';
import { getAuthContext } from '../../middleware/authenticate.js';
import { getValidated } from '../../middleware/validate.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { AdminService } from './admin.service.js';

function getMeta(req: Request): RequestMeta {
  return {
    ip: req.ip ?? null,
    userAgent: req.header('user-agent') ?? null,
  };
}

export class AdminController {
  private readonly service: AdminService;

  public constructor(service: AdminService) {
    this.service = service;
  }

  public listUsers = async (_req: Request, res: Response): Promise<void> => {
    const { query } = getValidated<unknown, AdminUsersQuery>(res);
    const result = await this.service.listUsers(query);
    res.status(200).json({
      data: result.items,
      ...(result.nextCursor ? { meta: { nextCursor: result.nextCursor } } : {}),
    });
  };

  public updateUserStatus = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params, body } = getValidated<UpdateAdminUserStatusRequest, unknown, { id: string }>(
      res,
    );
    const data = await this.service.updateUserStatus(auth, params.id, body, getMeta(req));
    res.status(200).json({ data });
  };

  public grantRole = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params } = getValidated<unknown, unknown, { id: string; role: 'VERIFIER' | 'ADMIN' }>(
      res,
    );
    const data = await this.service.grantRole(auth, params.id, params.role, getMeta(req));
    res.status(200).json({ data });
  };

  public revokeRole = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params } = getValidated<unknown, unknown, { id: string; role: 'VERIFIER' | 'ADMIN' }>(
      res,
    );
    const data = await this.service.revokeRole(auth, params.id, params.role, getMeta(req));
    res.status(200).json({ data });
  };

  public listIssuers = async (_req: Request, res: Response): Promise<void> => {
    const { query } = getValidated<unknown, AdminIssuersQuery>(res);
    const result = await this.service.listIssuers(query);
    res.status(200).json({
      data: result.items,
      ...(result.nextCursor ? { meta: { nextCursor: result.nextCursor } } : {}),
    });
  };

  public createIssuer = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { body } = getValidated<CreateTrustedIssuerRequest>(res);
    const data = await this.service.createIssuer(auth, body, getMeta(req));
    res.status(201).json({ data });
  };

  public updateIssuer = async (req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { params, body } = getValidated<UpdateTrustedIssuerRequest, unknown, { id: string }>(res);
    const data = await this.service.updateIssuer(auth, params.id, body, getMeta(req));
    res.status(200).json({ data });
  };
}
