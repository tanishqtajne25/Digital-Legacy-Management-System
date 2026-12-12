import { ERROR_CODES, type ErrorCode } from '@legacy/shared';

export interface FieldError {
  readonly field: string;
  readonly message: string;
}

export interface AppErrorOptions {
  readonly status: number;
  readonly title: string;
  readonly code: ErrorCode;
  readonly detail: string;
  readonly errors?: readonly FieldError[] | undefined;
  readonly retryAfterSec?: number | undefined;
}

export class AppError extends Error {
  public readonly status: number;
  public readonly title: string;
  public readonly code: ErrorCode;
  public readonly detail: string;
  public readonly errors?: readonly FieldError[] | undefined;
  public readonly retryAfterSec?: number | undefined;

  public constructor(options: AppErrorOptions) {
    super(options.detail);
    this.name = new.target.name;
    this.status = options.status;
    this.title = options.title;
    this.code = options.code;
    this.detail = options.detail;
    this.errors = options.errors;
    this.retryAfterSec = options.retryAfterSec;
  }
}

export class BadRequestError extends AppError {
  public constructor(detail = 'Malformed request') {
    super({
      status: 400,
      title: 'Bad Request',
      code: ERROR_CODES.BAD_REQUEST,
      detail,
    });
  }
}

export class ValidationError extends AppError {
  public constructor(errors: readonly FieldError[], detail = 'Request validation failed') {
    super({
      status: 422,
      title: 'Unprocessable Entity',
      code: ERROR_CODES.VALIDATION_FAILED,
      detail,
      errors,
    });
  }
}

export class AuthError extends AppError {
  public constructor(
    detail = 'Authentication required',
    code: ErrorCode = ERROR_CODES.UNAUTHENTICATED,
  ) {
    super({
      status: 401,
      title: 'Unauthorized',
      code,
      detail,
    });
  }
}

export class ForbiddenError extends AppError {
  public constructor(detail = 'You do not have permission to perform this action') {
    super({
      status: 403,
      title: 'Forbidden',
      code: ERROR_CODES.FORBIDDEN,
      detail,
    });
  }
}

export class NotFoundError extends AppError {
  public constructor(detail = 'Resource not found') {
    super({
      status: 404,
      title: 'Not Found',
      code: ERROR_CODES.NOT_FOUND,
      detail,
    });
  }
}

export class ConflictError extends AppError {
  public constructor(detail = 'Conflict with current resource state') {
    super({
      status: 409,
      title: 'Conflict',
      code: ERROR_CODES.CONFLICT,
      detail,
    });
  }
}

export class PayloadTooLargeError extends AppError {
  public constructor(detail = 'Request payload exceeds maximum allowed size') {
    super({
      status: 413,
      title: 'Payload Too Large',
      code: ERROR_CODES.PAYLOAD_TOO_LARGE,
      detail,
    });
  }
}

export class UnsupportedMediaTypeError extends AppError {
  public constructor(detail = 'Content-Type must be application/json') {
    super({
      status: 415,
      title: 'Unsupported Media Type',
      code: ERROR_CODES.UNSUPPORTED_MEDIA_TYPE,
      detail,
    });
  }
}

export class RateLimitError extends AppError {
  public constructor(retryAfterSec: number, detail = 'Too many requests; please retry later') {
    super({
      status: 429,
      title: 'Too Many Requests',
      code: ERROR_CODES.RATE_LIMITED,
      detail,
      retryAfterSec,
    });
  }
}

export class ServiceUnavailableError extends AppError {
  public constructor(detail = 'Service temporarily unavailable') {
    super({
      status: 503,
      title: 'Service Unavailable',
      code: ERROR_CODES.SERVICE_UNAVAILABLE,
      detail,
    });
  }
}
