import type {
  CreateTrustedIssuerRequest,
  UpdateAdminUserStatusRequest,
  UpdateTrustedIssuerRequest,
} from '@legacy/shared';
import {
  type UseMutationResult,
  type UseQueryResult,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { type PaginatedResult, apiRequest, apiRequestPaginated } from '../../api/client.js';
import { queryKeys } from '../../api/query-keys.js';
import { useStepUpAction } from '../../app/step-up-context.js';
import type { AuditRowDto } from '../audit/index.js';

export interface AdminUserDto {
  readonly id: string;
  readonly email: string;
  readonly fullName: string;
  readonly status: string;
  readonly emailVerifiedAt: string | null;
  readonly createdAt: string;
  readonly roles: readonly string[];
}

export interface TrustedIssuerDto {
  readonly id: string;
  readonly name: string;
  readonly keyAlg: 'ED25519' | 'ECDSA_P256';
  readonly publicKeyPem: string;
  readonly isActive: boolean;
  readonly createdAt: string;
}

export interface AuditChainVerificationDto {
  readonly valid: boolean;
  readonly checkedCount: number;
  readonly brokenAtId: string | null;
  readonly reason: string | null;
}

export function useAdminUsers(filter?: {
  readonly q?: string;
  readonly status?: string;
}): UseQueryResult<PaginatedResult<AdminUserDto>> {
  const params = new URLSearchParams({ limit: '50' });
  if (filter?.q?.trim()) params.set('q', filter.q.trim());
  if (filter?.status) params.set('status', filter.status);
  return useQuery({
    queryKey: [...queryKeys.adminUsers, filter?.q ?? '', filter?.status ?? ''],
    queryFn: () => apiRequestPaginated<AdminUserDto>(`/api/v1/admin/users?${params.toString()}`),
  });
}

export function useUpdateUserStatus(): UseMutationResult<
  unknown,
  Error,
  { readonly userId: string; readonly body: UpdateAdminUserStatusRequest }
> {
  const qc = useQueryClient();
  const { runWithStepUp } = useStepUpAction();
  return useMutation({
    mutationFn: ({ userId, body }) =>
      runWithStepUp('Update user account status', () =>
        apiRequest(`/api/v1/admin/users/${encodeURIComponent(userId)}/status`, {
          method: 'PATCH',
          body,
        }),
      ),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: queryKeys.adminUsers });
    },
  });
}

export function useToggleUserRole(): UseMutationResult<
  unknown,
  Error,
  {
    readonly userId: string;
    readonly role: 'VERIFIER' | 'ADMIN';
    readonly action: 'grant' | 'revoke';
  }
> {
  const qc = useQueryClient();
  const { runWithStepUp } = useStepUpAction();
  return useMutation({
    mutationFn: ({ userId, role, action }) =>
      runWithStepUp(`${action === 'grant' ? 'Grant' : 'Revoke'} ${role} role`, () =>
        apiRequest(
          `/api/v1/admin/users/${encodeURIComponent(userId)}/roles/${encodeURIComponent(role)}`,
          {
            method: action === 'grant' ? 'POST' : 'DELETE',
            ...(action === 'grant' ? { body: {} } : {}),
          },
        ),
      ),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: queryKeys.adminUsers });
    },
  });
}

export function useAdminIssuers(): UseQueryResult<PaginatedResult<TrustedIssuerDto>> {
  return useQuery({
    queryKey: queryKeys.adminIssuers,
    queryFn: () => apiRequestPaginated<TrustedIssuerDto>('/api/v1/admin/issuers?limit=50'),
  });
}

export function useCreateIssuer(): UseMutationResult<
  TrustedIssuerDto,
  Error,
  CreateTrustedIssuerRequest
> {
  const qc = useQueryClient();
  const { runWithStepUp } = useStepUpAction();
  return useMutation({
    mutationFn: (body: CreateTrustedIssuerRequest) =>
      runWithStepUp('Register trusted document issuer', () =>
        apiRequest<TrustedIssuerDto>('/api/v1/admin/issuers', { method: 'POST', body }),
      ),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: queryKeys.adminIssuers });
    },
  });
}

export function useUpdateIssuer(): UseMutationResult<
  TrustedIssuerDto,
  Error,
  { readonly id: string; readonly body: UpdateTrustedIssuerRequest }
> {
  const qc = useQueryClient();
  const { runWithStepUp } = useStepUpAction();
  return useMutation({
    mutationFn: ({ id, body }) =>
      runWithStepUp('Update trusted document issuer', () =>
        apiRequest<TrustedIssuerDto>(`/api/v1/admin/issuers/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body,
        }),
      ),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: queryKeys.adminIssuers });
    },
  });
}

export function useAdminAudit(filter?: {
  readonly action?: string;
  readonly cursor?: string;
}): UseQueryResult<PaginatedResult<AuditRowDto>> {
  const params = new URLSearchParams({ limit: '25' });
  if (filter?.action?.trim()) params.set('action', filter.action.trim());
  if (filter?.cursor) params.set('cursor', filter.cursor);
  return useQuery({
    queryKey: [...queryKeys.auditAdmin, filter?.action ?? '', filter?.cursor ?? 'first'],
    queryFn: () => apiRequestPaginated<AuditRowDto>(`/api/v1/admin/audit?${params.toString()}`),
  });
}

export function useVerifyAuditChain(): UseMutationResult<AuditChainVerificationDto, Error, void> {
  return useMutation({
    mutationFn: () => apiRequest<AuditChainVerificationDto>('/api/v1/admin/audit/verify'),
  });
}
