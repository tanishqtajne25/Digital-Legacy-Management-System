import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const SAFE_REQUEST_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

/**
 * Assigns a correlation request ID to res.locals.requestId and X-Request-Id header (SEC-LOG-01).
 */
export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const headerValue = req.header('x-request-id');
  const requestId =
    headerValue && SAFE_REQUEST_ID_RE.test(headerValue) ? headerValue : randomUUID();
  res.locals['requestId'] = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
}

export function getRequestId(res: Response): string {
  const value: unknown = res.locals['requestId'];
  return typeof value === 'string' && value.length > 0 ? value : 'unknown';
}
