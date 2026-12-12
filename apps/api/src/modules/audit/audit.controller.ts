import type { AdminAuditQuery, AuditQuery } from '@legacy/shared';
import type { Request, Response } from 'express';
import { getAuthContext } from '../../middleware/authenticate.js';
import { getValidated } from '../../middleware/validate.js';
import type { AuditService } from './audit.service.js';

export class AuditController {
  private readonly service: AuditService;

  public constructor(service: AuditService) {
    this.service = service;
  }

  public listMyAudit = async (_req: Request, res: Response): Promise<void> => {
    const auth = getAuthContext(res);
    const { query } = getValidated<unknown, AuditQuery>(res);
    const result = await this.service.listMyAudit(auth.userId, query);
    res.status(200).json({
      data: result.items,
      ...(result.nextCursor ? { meta: { nextCursor: result.nextCursor } } : {}),
    });
  };

  public listAdminAudit = async (_req: Request, res: Response): Promise<void> => {
    const { query } = getValidated<unknown, AdminAuditQuery>(res);
    const result = await this.service.listAdminAudit(query);
    res.status(200).json({
      data: result.items,
      ...(result.nextCursor ? { meta: { nextCursor: result.nextCursor } } : {}),
    });
  };

  public verifyChain = async (_req: Request, res: Response): Promise<void> => {
    const data = await this.service.verifyChain();
    res.status(200).json({ data });
  };
}
