import type { CreateClaimRequest, DocumentTypeDto } from '@legacy/shared';
import {
  type UseMutationResult,
  type UseQueryResult,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  type PaginatedResult,
  apiDownloadBlob,
  apiRequest,
  apiRequestPaginated,
  apiUpload,
} from '../../api/client.js';
import { queryKeys } from '../../api/query-keys.js';
import { useStepUpAction } from '../../app/step-up-context.js';
import type { ClaimDetailDto, ClaimDocumentDto, ClaimListItemDto } from './types.js';

export function useMyClaims(): UseQueryResult<PaginatedResult<ClaimListItemDto>> {
  return useQuery({
    queryKey: queryKeys.claims,
    queryFn: () => apiRequestPaginated<ClaimListItemDto>('/api/v1/claims?limit=50'),
  });
}

export function useClaimsAgainstMe(): UseQueryResult<PaginatedResult<ClaimListItemDto>> {
  return useQuery({
    queryKey: queryKeys.claimsAgainstMe,
    queryFn: () => apiRequestPaginated<ClaimListItemDto>('/api/v1/me/claims-against-me?limit=50'),
  });
}

export function useClaimDetail(claimId: string): UseQueryResult<ClaimDetailDto> {
  return useQuery({
    queryKey: queryKeys.claimDetail(claimId),
    queryFn: () => apiRequest<ClaimDetailDto>(`/api/v1/claims/${encodeURIComponent(claimId)}`),
    enabled: Boolean(claimId),
  });
}

export function useCreateClaim(): UseMutationResult<ClaimDetailDto, Error, CreateClaimRequest> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateClaimRequest) =>
      apiRequest<ClaimDetailDto>('/api/v1/claims', { method: 'POST', body }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: queryKeys.claims });
    },
  });
}

export function useUploadClaimDocument(
  claimId: string,
): UseMutationResult<
  ClaimDocumentDto,
  Error,
  { readonly docType: DocumentTypeDto; readonly file: File }
> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ docType, file }) => {
      const formData = new FormData();
      formData.append('docType', docType);
      formData.append('file', file);
      return apiUpload<ClaimDocumentDto>(
        `/api/v1/claims/${encodeURIComponent(claimId)}/documents`,
        formData,
      );
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: queryKeys.claimDetail(claimId) });
    },
  });
}

export function useDeleteClaimDocument(claimId: string): UseMutationResult<void, Error, string> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (docId: string) =>
      apiRequest<void>(
        `/api/v1/claims/${encodeURIComponent(claimId)}/documents/${encodeURIComponent(docId)}`,
        { method: 'DELETE' },
      ),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: queryKeys.claimDetail(claimId) });
    },
  });
}

export function useSubmitClaim(claimId: string): UseMutationResult<ClaimDetailDto, Error, void> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiRequest<ClaimDetailDto>(`/api/v1/claims/${encodeURIComponent(claimId)}/submit`, {
        method: 'POST',
        body: {},
      }),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.claims }),
        qc.invalidateQueries({ queryKey: queryKeys.claimDetail(claimId) }),
      ]);
    },
  });
}

export function useWithdrawClaim(claimId: string): UseMutationResult<ClaimDetailDto, Error, void> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiRequest<ClaimDetailDto>(`/api/v1/claims/${encodeURIComponent(claimId)}/withdraw`, {
        method: 'POST',
        body: {},
      }),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.claims }),
        qc.invalidateQueries({ queryKey: queryKeys.claimDetail(claimId) }),
      ]);
    },
  });
}

export function useContestClaim(): UseMutationResult<
  ClaimDetailDto,
  Error,
  { readonly claimId: string; readonly reason?: string | undefined }
> {
  const qc = useQueryClient();
  const { runWithStepUp } = useStepUpAction();
  return useMutation({
    mutationFn: ({ claimId, reason }) =>
      runWithStepUp('Contest claim during waiting period', () =>
        apiRequest<ClaimDetailDto>(`/api/v1/claims/${encodeURIComponent(claimId)}/contest`, {
          method: 'POST',
          body: reason ? { reason } : {},
        }),
      ),
    onSuccess: async (_, vars) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.claimsAgainstMe }),
        qc.invalidateQueries({ queryKey: queryKeys.claimDetail(vars.claimId) }),
      ]);
    },
  });
}

export function useRevokeClaim(): UseMutationResult<
  ClaimDetailDto,
  Error,
  { readonly claimId: string; readonly reason?: string | undefined }
> {
  const qc = useQueryClient();
  const { runWithStepUp } = useStepUpAction();
  return useMutation({
    mutationFn: ({ claimId, reason }) =>
      runWithStepUp('Revoke incapacity release', () =>
        apiRequest<ClaimDetailDto>(`/api/v1/claims/${encodeURIComponent(claimId)}/revoke`, {
          method: 'POST',
          body: reason ? { reason } : {},
        }),
      ),
    onSuccess: async (_, vars) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.claimsAgainstMe }),
        qc.invalidateQueries({ queryKey: queryKeys.claimDetail(vars.claimId) }),
      ]);
    },
  });
}

export function useDownloadEvidence(): UseMutationResult<void, Error, string> {
  return useMutation({
    mutationFn: (claimId: string) =>
      apiDownloadBlob(
        `/api/v1/claims/${encodeURIComponent(claimId)}/evidence`,
        `evidence-${claimId.slice(0, 8)}.pdf`,
      ),
  });
}
