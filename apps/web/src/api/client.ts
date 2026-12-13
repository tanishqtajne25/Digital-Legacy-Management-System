import {
  ERROR_CODES,
  type ProblemDetails,
  type RoleName,
  problemDetailsSchema,
} from '@legacy/shared';

export interface CurrentUserProfile {
  readonly id: string;
  readonly email: string;
  readonly fullName: string;
  readonly phone: string | null;
  readonly waitingPeriodDays: number;
  readonly status: string;
  readonly roles: readonly RoleName[];
  readonly mfaEnabled: boolean;
  readonly createdAt: string;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly title: string;
  public readonly detail: string;
  public readonly requestId: string;
  public readonly errors?: ProblemDetails['errors'];

  public constructor(problem: ProblemDetails) {
    super(problem.detail);
    this.name = 'ApiError';
    this.status = problem.status;
    this.code = problem.code;
    this.title = problem.title;
    this.detail = problem.detail;
    this.requestId = problem.requestId;
    this.errors = problem.errors;
  }

  public isStepUpRequired(): boolean {
    return this.status === 401 && this.code === ERROR_CODES.STEP_UP_REQUIRED;
  }

  public toProblemDetails(): ProblemDetails {
    return {
      type: 'about:blank',
      title: this.title,
      status: this.status,
      detail: this.detail,
      code: this.code,
      requestId: this.requestId,
      ...(this.errors ? { errors: this.errors } : {}),
    };
  }
}

/**
 * Access token kept strictly in JS module memory (SEC-WEB-01: never localStorage/sessionStorage).
 */
let inMemoryAccessToken: string | null = null;
let refreshInFlight: Promise<string | null> | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

export function setOnUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export function decodeJwtAmr(token: string | null): readonly string[] {
  if (!token) {
    return [];
  }
  const parts = token.split('.');
  const payloadB64 = parts[1];
  if (!payloadB64) {
    return [];
  }
  try {
    const normalized = payloadB64.replace(/-/g, '+').replace(/_/g, '/');
    const json = atob(normalized);
    const parsed = JSON.parse(json) as { amr?: unknown };
    return Array.isArray(parsed.amr)
      ? parsed.amr.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

const SKIP_REFRESH_PATHS = new Set([
  '/api/v1/auth/login',
  '/api/v1/auth/login/mfa',
  '/api/v1/auth/refresh',
  '/api/v1/auth/register',
  '/api/v1/auth/verify-email',
  '/api/v1/auth/forgot-password',
  '/api/v1/auth/reset-password',
]);

async function parseErrorResponse(response: Response): Promise<ApiError> {
  try {
    const raw: unknown = await response.json();
    const parsed = problemDetailsSchema.safeParse(raw);
    if (parsed.success) {
      return new ApiError(parsed.data);
    }
  } catch {
    // Fallback below for non-JSON error responses
  }
  return new ApiError({
    type: 'about:blank',
    title: response.statusText || 'Request failed',
    status: response.status,
    detail: `Request failed with status ${String(response.status)}`,
    code: ERROR_CODES.INTERNAL_ERROR,
    requestId: response.headers.get('x-request-id') ?? 'unknown',
  });
}

/**
 * Single-flight silent refresh via the httpOnly `__Host-refresh` cookie (SEC-WEB-01, SEC-SESS-03).
 */
export async function silentRefresh(): Promise<string | null> {
  if (refreshInFlight) {
    return refreshInFlight;
  }

  refreshInFlight = (async () => {
    try {
      const response = await fetch('/api/v1/auth/refresh', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({}),
      });
      if (!response.ok) {
        inMemoryAccessToken = null;
        return null;
      }
      const body = (await response.json()) as { data?: { accessToken?: unknown } };
      const token = typeof body.data?.accessToken === 'string' ? body.data.accessToken : null;
      inMemoryAccessToken = token;
      return token;
    } catch {
      inMemoryAccessToken = null;
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export interface ApiRequestOptions {
  readonly method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  readonly body?: unknown;
  readonly isCookieCsrfEndpoint?: boolean;
}

export interface PaginatedResult<T> {
  readonly items: readonly T[];
  readonly nextCursor?: string | undefined;
}

async function fetchWithAuthRetry(
  path: string,
  buildInit: (token: string | null) => RequestInit,
): Promise<Response> {
  const execute = async (tokenOverride?: string | null): Promise<Response> => {
    const token = tokenOverride !== undefined ? tokenOverride : inMemoryAccessToken;
    return fetch(path, buildInit(token));
  };

  let response = await execute();

  if (response.status === 401 && !SKIP_REFRESH_PATHS.has(path)) {
    const errClone = response.clone();
    const peekErr = await parseErrorResponse(errClone);
    if (!peekErr.isStepUpRequired() && peekErr.code !== ERROR_CODES.MFA_REQUIRED) {
      const nextToken = await silentRefresh();
      if (nextToken) {
        response = await execute(nextToken);
      } else {
        unauthorizedHandler?.();
      }
    }
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return response;
}

function buildJsonInit(options: ApiRequestOptions, token: string | null): RequestInit {
  const headers = new Headers();
  if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (options.isCookieCsrfEndpoint) {
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }

  return {
    method: options.method ?? 'GET',
    credentials: 'include',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  };
}

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const response = await fetchWithAuthRetry(path, (token) => buildJsonInit(options, token));

  if (response.status === 204) {
    return undefined as T;
  }

  const json = (await response.json()) as { data: T };
  return json.data;
}

export async function apiRequestPaginated<T>(path: string): Promise<PaginatedResult<T>> {
  const response = await fetchWithAuthRetry(path, (token) => buildJsonInit({}, token));
  const json = (await response.json()) as {
    data: readonly T[];
    meta?: { nextCursor?: string };
  };
  return {
    items: json.data,
    nextCursor: json.meta?.nextCursor,
  };
}

export async function apiUpload<T>(path: string, formData: FormData): Promise<T> {
  const response = await fetchWithAuthRetry(path, (token) => {
    const headers = new Headers();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    return {
      method: 'POST',
      credentials: 'include',
      headers,
      body: formData,
    };
  });

  const json = (await response.json()) as { data: T };
  return json.data;
}

export async function apiDownloadBlob(path: string, fallbackFilename: string): Promise<void> {
  const response = await fetchWithAuthRetry(path, (token) => buildJsonInit({}, token));
  const blob = await response.blob();
  const disposition = response.headers.get('content-disposition');
  const match = disposition ? /filename="([^"]+)"/i.exec(disposition) : null;
  const filename = match?.[1] ?? fallbackFilename;

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function fetchCurrentUser(): Promise<CurrentUserProfile> {
  return apiRequest<CurrentUserProfile>('/api/v1/me');
}

export async function logoutSession(): Promise<void> {
  try {
    await apiRequest<void>('/api/v1/auth/logout', {
      method: 'POST',
      body: {},
      isCookieCsrfEndpoint: true,
    });
  } finally {
    inMemoryAccessToken = null;
  }
}

export async function submitStepUpVerification(input: {
  readonly code?: string | undefined;
  readonly password?: string | undefined;
}): Promise<void> {
  await apiRequest<{ message: string }>('/api/v1/auth/step-up', {
    method: 'POST',
    body: input,
  });
}
