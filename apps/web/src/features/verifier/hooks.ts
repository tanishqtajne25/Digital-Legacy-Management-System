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
} from '../../api/client.js';
import { queryKeys } from '../../api/query-keys.js';
import { useStepUpAction } from '../../app/step-up-context.js';
import type { ClaimDetailDto, ClaimListItemDto } from '../claims/types.js';

export function useVerifierQueue(
  status?: string,
): UseQueryResult<PaginatedResult<ClaimListItemDto>> {
  const params = new URLSearchParams({ limit: '50' });
  if (status) params.set('status', status);
  return useQuery({
    queryKey: queryKeys.verifierQueue(status),
    queryFn: () =>
      apiRequestPaginated<ClaimListItemDto>(`/api/v1/verifier/claims?${params.toString()}`),
  });
}

export function useVerifierDetail(claimId: string): UseQueryResult<ClaimDetailDto> {
  return useQuery({
    queryKey: queryKeys.verifierDetail(claimId),
    queryFn: () =>
      apiRequest<ClaimDetailDto>(`/api/v1/verifier/claims/${encodeURIComponent(claimId)}`),
    enabled: Boolean(claimId),
  });
}

export function useDownloadVerifierDoc(
  claimId: string,
): UseMutationResult<void, Error, { readonly docId: string; readonly originalName: string }> {
  return useMutation({
    gcTime: 0,
    mutationFn: ({ docId, originalName }) =>
      apiDownloadBlob(
        `/api/v1/verifier/claims/${encodeURIComponent(claimId)}/documents/${encodeURIComponent(docId)}`,
        originalName,
      ),
  });
}

export function useApproveClaim(
  claimId: string,
): UseMutationResult<ClaimDetailDto, Error, { readonly decisionNote?: string | undefined }> {
  const qc = useQueryClient();
  const { runWithStepUp } = useStepUpAction();
  return useMutation({
    mutationFn: ({ decisionNote }) =>
      runWithStepUp('Approve claim into owner waiting period', () =>
        apiRequest<ClaimDetailDto>(
          `/api/v1/verifier/claims/${encodeURIComponent(claimId)}/approve`,
          {
            method: 'POST',
            body: decisionNote ? { decisionNote } : {},
          },
        ),
      ),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.verifierQueue() }),
        qc.invalidateQueries({ queryKey: queryKeys.verifierDetail(claimId) }),
      ]);
    },
  });
}

export function useRejectClaim(claimId: string): UseMutationResult<ClaimDetailDto, Error, string> {
  const qc = useQueryClient();
  const { runWithStepUp } = useStepUpAction();
  return useMutation({
    mutationFn: (decisionNote: string) =>
      runWithStepUp('Reject claim with verification note', () =>
        apiRequest<ClaimDetailDto>(
          `/api/v1/verifier/claims/${encodeURIComponent(claimId)}/reject`,
          {
            method: 'POST',
            body: { decisionNote },
          },
        ),
      ),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.verifierQueue() }),
        qc.invalidateQueries({ queryKey: queryKeys.verifierDetail(claimId) }),
      ]);
    },
  });
}

export function useRequestMoreInfo(
  claimId: string,
): UseMutationResult<ClaimDetailDto, Error, string> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (decisionNote: string) =>
      apiRequest<ClaimDetailDto>(
        `/api/v1/verifier/claims/${encodeURIComponent(claimId)}/request-info`,
        {
          method: 'POST',
          body: { decisionNote },
        },
      ),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.verifierQueue() }),
        qc.invalidateQueries({ queryKey: queryKeys.verifierDetail(claimId) }),
      ]);
    },
  });
}
