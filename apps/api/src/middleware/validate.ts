import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ZodError, ZodType } from 'zod';
import { type FieldError, ValidationError } from '../lib/errors.js';

export interface ValidationSchemas<TBody = unknown, TQuery = unknown, TParams = unknown> {
  readonly body?: ZodType<TBody> | undefined;
  readonly query?: ZodType<TQuery> | undefined;
  readonly params?: ZodType<TParams> | undefined;
}

export interface ValidatedData<TBody = unknown, TQuery = unknown, TParams = unknown> {
  readonly body: TBody;
  readonly query: TQuery;
  readonly params: TParams;
}

function mapZodIssues(error: ZodError, location: string): FieldError[] {
  return error.issues.map((issue) => ({
    field: issue.path.length > 0 ? `${location}.${issue.path.join('.')}` : location,
    message: issue.message,
  }));
}

/**
 * Validates request body, query, and params against strict Zod schemas (SEC-INPUT-01).
 */
export function validate<TBody = unknown, TQuery = unknown, TParams = unknown>(
  schemas: ValidationSchemas<TBody, TQuery, TParams>,
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const errors: FieldError[] = [];
    let parsedBody: unknown = req.body;
    let parsedQuery: unknown = req.query;
    let parsedParams: unknown = req.params;

    if (schemas.body) {
      const result = schemas.body.safeParse(req.body);
      if (!result.success) {
        errors.push(...mapZodIssues(result.error, 'body'));
      } else {
        parsedBody = result.data;
      }
    }

    if (schemas.query) {
      const result = schemas.query.safeParse(req.query);
      if (!result.success) {
        errors.push(...mapZodIssues(result.error, 'query'));
      } else {
        parsedQuery = result.data;
      }
    }

    if (schemas.params) {
      const result = schemas.params.safeParse(req.params);
      if (!result.success) {
        errors.push(...mapZodIssues(result.error, 'params'));
      } else {
        parsedParams = result.data;
      }
    }

    if (errors.length > 0) {
      next(new ValidationError(errors));
      return;
    }

    res.locals['validated'] = {
      body: parsedBody,
      query: parsedQuery,
      params: parsedParams,
    };
    next();
  };
}

export function getValidated<TBody = unknown, TQuery = unknown, TParams = unknown>(
  res: Response,
): ValidatedData<TBody, TQuery, TParams> {
  return res.locals['validated'] as ValidatedData<TBody, TQuery, TParams>;
}
