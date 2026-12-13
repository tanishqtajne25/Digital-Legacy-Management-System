import { ERROR_CODES } from '@legacy/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  type CurrentUserProfile,
  apiRequest,
  getAccessToken,
  setAccessToken,
} from './api/client.js';
import { AuthProvider, useAuth } from './app/auth-context.js';
import { RequireAuth, RequireRole } from './app/guards.js';
import { AppShellLayout } from './app/layouts.js';
import { useIdleTimer } from './lib/use-idle-timer.js';
import { applyProblemErrors } from './lib/utils.js';

function toBase64Url(value: string): string {
  return btoa(value).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function makeFakeJwt(amr: readonly string[], sid = 's-1'): string {
  const header = toBase64Url(JSON.stringify({ alg: 'EdDSA', typ: 'JWT' }));
  const payload = toBase64Url(JSON.stringify({ sub: 'u-1', sid, amr }));
  return `${header}.${payload}.fakesig`;
}

function getRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

const SAMPLE_USER: CurrentUserProfile = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'owner@test.example',
  fullName: 'Synthetic Owner',
  phone: null,
  waitingPeriodDays: 7,
  status: 'ACTIVE',
  roles: ['USER'],
  mfaEnabled: true,
  createdAt: '2026-12-13T00:00:00.000Z',
};

describe('Phase 10 Frontend Foundation (SEC-WEB-01..03)', () => {
  beforeEach(() => {
    setAccessToken(null);
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    setAccessToken(null);
  });

  it('keeps access tokens in memory only and performs single-flight silent refresh on 401 (SEC-WEB-01, SEC-SESS-03)', async () => {
    const expiredJwt = makeFakeJwt(['pwd', 'mfa'], 's-old');
    const freshJwt = makeFakeJwt(['pwd', 'mfa'], 's-new');
    setAccessToken(expiredJwt);

    let refreshCalls = 0;
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = getRequestUrl(input);

      if (url === '/api/v1/auth/refresh') {
        refreshCalls += 1;
        const headers = new Headers(init?.headers);
        expect(headers.get('X-Requested-With')).toBe('XMLHttpRequest');
        expect(init?.credentials).toBe('include');
        return Promise.resolve(
          new Response(JSON.stringify({ data: { accessToken: freshJwt } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }

      const authHeader = new Headers(init?.headers).get('Authorization');
      if (authHeader === `Bearer ${expiredJwt}`) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              type: 'about:blank',
              title: 'Unauthorized',
              status: 401,
              detail: 'Token expired',
              code: ERROR_CODES.UNAUTHENTICATED,
              requestId: 'req-1',
            }),
            { status: 401, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }

      expect(authHeader).toBe(`Bearer ${freshJwt}`);
      return Promise.resolve(
        new Response(JSON.stringify({ data: { ok: true } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    });

    vi.stubGlobal('fetch', fetchMock);

    // Two concurrent 401 requests must coalesce into exactly ONE refresh call
    const [r1, r2] = await Promise.all([
      apiRequest<{ ok: boolean }>('/api/v1/assets'),
      apiRequest<{ ok: boolean }>('/api/v1/contacts'),
    ]);

    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(refreshCalls).toBe(1);
    expect(getAccessToken()).toBe(freshJwt);
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('does not trigger silent refresh on STEP_UP_REQUIRED and maps problem+json errors to form fields', async () => {
    setAccessToken(makeFakeJwt(['pwd', 'mfa']));
    const fetchMock = vi.fn(() => {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            type: 'about:blank',
            title: 'Unauthorized',
            status: 401,
            detail: 'Step-up authentication required',
            code: ERROR_CODES.STEP_UP_REQUIRED,
            requestId: 'req-stepup',
            errors: [{ field: 'body.email', message: 'Invalid email format' }],
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    let caught: unknown;
    try {
      await apiRequest('/api/v1/assets/123/reveal', { method: 'POST', body: {} });
    } catch (err: unknown) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ApiError);
    expect((caught as ApiError).isStepUpRequired()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const setError = vi.fn();
    applyProblemErrors((caught as ApiError).toProblemDetails(), setError);
    expect(setError).toHaveBeenCalledWith('email', {
      type: 'server',
      message: 'Invalid email format',
    });
  });

  it('restores authenticated session on mount/reload via refresh cookie without touching browser storage', async () => {
    const freshJwt = makeFakeJwt(['pwd', 'mfa']);
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = getRequestUrl(input);
      if (url === '/api/v1/auth/refresh') {
        return Promise.resolve(
          new Response(JSON.stringify({ data: { accessToken: freshJwt } }), { status: 200 }),
        );
      }
      if (url === '/api/v1/me') {
        return Promise.resolve(
          new Response(JSON.stringify({ data: SAMPLE_USER }), { status: 200 }),
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });
    vi.stubGlobal('fetch', fetchMock);

    function ProfileProbe() {
      const { user } = useAuth();
      return <div data-testid="user-name">{user?.fullName}</div>;
    }

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/dashboard']}>
            <Routes>
              <Route element={<RequireAuth />}>
                <Route element={<AppShellLayout />}>
                  <Route path="/dashboard" element={<ProfileProbe />} />
                  <Route element={<RequireRole roles={['ADMIN']} />}>
                    <Route path="/admin/users" element={<div>Admin Users</div>} />
                  </Route>
                </Route>
              </Route>
              <Route path="/login" element={<div>Login Page</div>} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('user-name')).toHaveTextContent('Synthetic Owner');
    });

    // Role-aware sidebar renders Owner nav and hides Admin/Verifier items
    expect(screen.getByText('My Vault')).toBeInTheDocument();
    expect(screen.queryByText('Admin Users')).not.toBeInTheDocument();
    expect(screen.queryByText('Verifier Queue')).not.toBeInTheDocument();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('triggers idle warning and auto-logout after inactivity (SEC-WEB-03)', () => {
    vi.useFakeTimers();
    const onIdle = vi.fn();

    function IdleProbe() {
      const state = useIdleTimer({
        enabled: true,
        timeoutMs: 10_000,
        warningWindowMs: 3_000,
        onIdle,
      });
      return (
        <div>
          <span data-testid="warn">{String(state.isWarningVisible)}</span>
          <span data-testid="rem">{String(state.secondsRemaining)}</span>
        </div>
      );
    }

    render(<IdleProbe />);
    expect(screen.getByTestId('warn')).toHaveTextContent('false');

    act(() => {
      vi.advanceTimersByTime(8000);
    });
    expect(screen.getByTestId('warn')).toHaveTextContent('true');

    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(onIdle).toHaveBeenCalledTimes(1);
  });
});
