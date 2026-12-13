import type { ChangePasswordRequest, UpdateMeRequest } from '@legacy/shared';
import {
  type UseMutationResult,
  type UseQueryResult,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { type PaginatedResult, apiRequest, apiRequestPaginated } from '../../api/client.js';
import { queryKeys } from '../../api/query-keys.js';
import { useAuth } from '../../app/auth-context.js';
import { useStepUpAction } from '../../app/step-up-context.js';

export interface SessionDto {
  readonly id: string;
  readonly userAgent: string | null;
  readonly ip: string | null;
  readonly mfaAt: string | null;
  readonly createdAt: string;
  readonly isCurrent: boolean;
}

export function useSessions(): UseQueryResult<PaginatedResult<SessionDto>> {
  return useQuery({
    queryKey: queryKeys.sessions,
    queryFn: () => apiRequestPaginated<SessionDto>('/api/v1/me/sessions?limit=50'),
  });
}

export function useUpdateProfile(
  requireStepUp = false,
): UseMutationResult<unknown, Error, UpdateMeRequest> {
  const qc = useQueryClient();
  const { refreshProfile } = useAuth();
  const { runWithStepUp } = useStepUpAction();

  return useMutation({
    mutationFn: (body: UpdateMeRequest) => {
      const exec = (): Promise<unknown> => apiRequest('/api/v1/me', { method: 'PATCH', body });
      return requireStepUp ? runWithStepUp('Update waiting period policy', exec) : exec();
    },
    onSuccess: async () => {
      await Promise.all([qc.invalidateQueries({ queryKey: queryKeys.me }), refreshProfile()]);
    },
  });
}

export function useChangePassword(): UseMutationResult<
  { readonly message: string },
  Error,
  ChangePasswordRequest
> {
  const { runWithStepUp } = useStepUpAction();
  return useMutation({
    mutationFn: (body: ChangePasswordRequest) =>
      runWithStepUp('Change account password', () =>
        apiRequest<{ readonly message: string }>('/api/v1/auth/change-password', {
          method: 'POST',
          body,
        }),
      ),
  });
}

export function useRegenerateRecoveryCodes(): UseMutationResult<
  { readonly recoveryCodes: readonly string[] },
  Error,
  void
> {
  const { runWithStepUp } = useStepUpAction();
  return useMutation({
    mutationFn: () =>
      runWithStepUp('Regenerate 10 single-use recovery codes', () =>
        apiRequest<{ readonly recoveryCodes: readonly string[] }>('/api/v1/me/mfa/recovery-codes', {
          method: 'POST',
          body: {},
        }),
      ),
  });
}

export function useDisableMfa(): UseMutationResult<{ readonly message: string }, Error, void> {
  const { runWithStepUp } = useStepUpAction();
  const { refreshProfile } = useAuth();
  return useMutation({
    mutationFn: () =>
      runWithStepUp('Disable TOTP two-factor authentication', () =>
        apiRequest<{ readonly message: string }>('/api/v1/me/mfa/disable', {
          method: 'POST',
          body: {},
        }),
      ),
    onSuccess: async () => {
      await refreshProfile();
    },
  });
}

export function useRevokeSession(): UseMutationResult<void, Error, string> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) =>
      apiRequest<void>(`/api/v1/me/sessions/${encodeURIComponent(sessionId)}`, {
        method: 'DELETE',
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: queryKeys.sessions });
    },
  });
}
