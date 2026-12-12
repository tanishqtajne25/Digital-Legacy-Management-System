import { type HealthStatusDto } from '@legacy/shared';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { ServiceUnavailableError } from '../../lib/errors.js';
import { declareAccess } from '../../middleware/authorize.js';

export interface ReadinessChecker {
  checkDatabase(): Promise<void>;
  checkRedis(): Promise<void>;
}

/**
 * Operational health routes (§8.2): never expose version or dependency internals.
 */
export function createHealthRouter(readiness: ReadinessChecker): Router {
  const router = Router();

  router.get('/live', declareAccess('PUBLIC'), (_req: Request, res: Response) => {
    const body: HealthStatusDto = { data: { status: 'ok' } };
    res.status(200).json(body);
  });

  router.get(
    '/ready',
    declareAccess('PUBLIC'),
    async (_req: Request, res: Response, next: NextFunction) => {
      try {
        await Promise.all([readiness.checkDatabase(), readiness.checkRedis()]);
        const body: HealthStatusDto = { data: { status: 'ok' } };
        res.status(200).json(body);
      } catch {
        next(new ServiceUnavailableError('Service dependencies are not ready'));
      }
    },
  );

  return router;
}
