import { ERROR_CODES } from '@legacy/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest, setAccessToken } from './api/client.js';
import { StepUpProvider, useStepUpAction } from './app/step-up-context.js';
import { ClaimTimeline } from './components/shared/claim-timeline.js';
import { SECRET_AUTO_HIDE_MS, SecretMaskViewer } from './components/shared/secret-viewer.js';
import { RegisterPage } from './features/auth/register-page.js';

function getRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

describe('Phase 11 Frontend Features & Security (SEC-WEB-04..06)', () => {
  beforeEach(() => {
    setAccessToken('in-memory-token');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    setAccessToken(null);
  });

  it('masks secrets by default, auto-hides after 30s, and clears clipboard after 30s (SEC-WEB-04)', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const onClear = vi.fn();
    const { rerender } = render(<SecretMaskViewer secret={null} onClear={onClear} />);
    expect(screen.getByText(/Encrypted payload hidden/i)).toBeInTheDocument();

    rerender(
      <SecretMaskViewer
        secret={{ accountNumber: 'SYNTHETIC-1234', recoveryNote: 'test-only' }}
        onClear={onClear}
      />,
    );

    expect(screen.getByText('SYNTHETIC-1234')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Copy/i }));
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(SECRET_AUTO_HIDE_MS);
    });

    expect(onClear).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenLastCalledWith('');
  });

  it('uses proper autocomplete and password input semantics without blocking paste (SEC-WEB-06)', () => {
    render(
      <MemoryRouter>
        <RegisterPage />
      </MemoryRouter>,
    );

    const emailInput = screen.getByLabelText(/Email Address/i);
    const passwordInput = screen.getByLabelText(/^Password$/i);

    expect(emailInput).toHaveAttribute('type', 'email');
    expect(emailInput).toHaveAttribute('autocomplete', 'email');
    expect(passwordInput).toHaveAttribute('type', 'password');
    expect(passwordInput).toHaveAttribute('autocomplete', 'new-password');
    expect(passwordInput.getAttribute('onpaste')).toBeNull();
  });

  it('triggers StepUpDialog on STEP_UP_REQUIRED and retries the protected request automatically', async () => {
    let steppedUp = false;
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = getRequestUrl(input);
      if (url === '/api/v1/auth/step-up') {
        steppedUp = true;
        return Promise.resolve(
          new Response(JSON.stringify({ data: { message: 'Step-up verified' } }), { status: 200 }),
        );
      }
      if (url === '/api/v1/assets/asset-1/reveal') {
        if (!steppedUp) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                type: 'about:blank',
                title: 'Unauthorized',
                status: 401,
                detail: 'Recent MFA verification required',
                code: ERROR_CODES.STEP_UP_REQUIRED,
                requestId: 'req-step',
              }),
              { status: 401, headers: { 'Content-Type': 'application/json' } },
            ),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ data: { id: 'asset-1', secret: 'decrypted-value' } }), {
            status: 200,
          }),
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });
    vi.stubGlobal('fetch', fetchMock);

    function StepUpProbe() {
      const { runWithStepUp } = useStepUpAction();
      return (
        <button
          type="button"
          onClick={() =>
            void runWithStepUp('Reveal asset secret', () =>
              apiRequest('/api/v1/assets/asset-1/reveal', { method: 'POST', body: {} }),
            )
          }
        >
          Trigger Protected Action
        </button>
      );
    }

    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <StepUpProvider>
          <StepUpProbe />
        </StepUpProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Trigger Protected Action/i }));

    await waitFor(() => {
      expect(screen.getByLabelText(/Authenticator Code/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/Authenticator Code/i), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: /Verify & Continue/i }));

    await waitFor(() => {
      expect(steppedUp).toBe(true);
      expect(
        fetchMock.mock.calls.filter(([u]) => getRequestUrl(u) === '/api/v1/assets/asset-1/reveal')
          .length,
      ).toBe(2);
    });
  });

  it('renders waiting period countdown and contest guidance on active claims', () => {
    const endsAt = new Date(Date.now() + 5 * 86_400_000).toISOString();
    render(
      <ClaimTimeline
        status="WAITING_PERIOD"
        trigger="DEATH"
        createdAt="2026-12-01T10:00:00.000Z"
        submittedAt="2026-12-01T10:05:00.000Z"
        waitingPeriodEndsAt={endsAt}
        decidedAt="2026-12-02T12:00:00.000Z"
        decisionNote="Verified civil registry seal"
      />,
    );

    expect(screen.getByText(/Mandatory Waiting Period/i)).toBeInTheDocument();
    expect(screen.getByText(/days? remaining/i)).toBeInTheDocument();
  });
});
