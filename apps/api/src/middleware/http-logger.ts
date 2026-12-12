import type { IncomingMessage, ServerResponse } from 'node:http';
import type { RequestHandler } from 'express';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';

export function createHttpLogger(logger: Logger): RequestHandler {
  return pinoHttp<IncomingMessage, ServerResponse>({
    logger,
    genReqId: (_req, res) => {
      const expressRes = res as ServerResponse & { locals?: Record<string, unknown> };
      const id = expressRes.locals?.['requestId'];
      return typeof id === 'string' ? id : 'unknown';
    },
    customProps: (_req, res) => {
      const expressRes = res as ServerResponse & { locals?: Record<string, unknown> };
      const id = expressRes.locals?.['requestId'];
      return { requestId: typeof id === 'string' ? id : 'unknown' };
    },
    customLogLevel: (_req, res, err) => {
      if (err || res.statusCode >= 500) {
        return 'error';
      }
      if (res.statusCode >= 400) {
        return 'warn';
      }
      return 'info';
    },
  });
}
