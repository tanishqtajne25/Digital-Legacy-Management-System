import { ERROR_CODES, type ProblemDetails } from '@legacy/shared';
import type { ErrorRequestHandler, NextFunction, Request, Response } from 'express';
import multer from 'multer';
import type { Logger } from 'pino';
import { AppError, BadRequestError, NotFoundError, PayloadTooLargeError } from '../lib/errors.js';
import { getRequestId } from './request-id.js';

interface BodyParserError extends Error {
  readonly status?: number;
  readonly type?: string;
}

function isBodyParserError(err: unknown): err is BodyParserError {
  return err instanceof Error && 'type' in err && typeof err.type === 'string';
}

export function notFoundHandler(_req: Request, _res: Response, next: NextFunction): void {
  next(new NotFoundError('The requested endpoint does not exist'));
}

/**
 * Converts thrown errors into RFC 9457 application/problem+json without leaking internals (SEC-LOG-04).
 */
export function createErrorHandler(logger: Logger): ErrorRequestHandler {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    const requestId = getRequestId(res);
    let mappedError: AppError | null = null;

    if (err instanceof AppError) {
      mappedError = err;
    } else if (err instanceof multer.MulterError) {
      mappedError =
        err.code === 'LIMIT_FILE_SIZE'
          ? new PayloadTooLargeError('Uploaded file exceeds maximum allowed size')
          : new BadRequestError(`Invalid upload: ${err.message}`);
    } else if (isBodyParserError(err)) {
      if (err.type === 'entity.too.large') {
        mappedError = new PayloadTooLargeError();
      } else if (err.type === 'entity.parse.failed') {
        mappedError = new BadRequestError('Malformed JSON payload');
      }
    }

    if (mappedError) {
      if (mappedError.status >= 500) {
        logger.error({ requestId, err, path: req.originalUrl }, mappedError.detail);
      } else {
        logger.warn(
          { requestId, code: mappedError.code, path: req.originalUrl },
          mappedError.detail,
        );
      }

      const body: ProblemDetails = {
        type: 'about:blank',
        title: mappedError.title,
        status: mappedError.status,
        detail: mappedError.detail,
        code: mappedError.code,
        requestId,
        ...(mappedError.errors ? { errors: [...mappedError.errors] } : {}),
      };

      res.status(mappedError.status).type('application/problem+json').json(body);
      return;
    }

    logger.error({ requestId, err, path: req.originalUrl }, 'Unhandled server error');

    const body: ProblemDetails = {
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
      detail: 'An unexpected error occurred',
      code: ERROR_CODES.INTERNAL_ERROR,
      requestId,
    };

    res.status(500).type('application/problem+json').json(body);
  };
}
