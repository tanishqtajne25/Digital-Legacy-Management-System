import type { AssetSecretPayload } from '@legacy/shared';
import {
  type UseMutationResult,
  type UseQueryResult,
  useMutation,
  useQuery,
} from '@tanstack/react-query';
import {
  type PaginatedResult,
  apiDownloadBlob,
  apiRequest,
  apiRequestPaginated,
} from '../../api/client.js';
import { queryKeys } from '../../api/query-keys.js';
import { useStepUpAction } from '../../app/step-up-context.js';

export interface ReleaseListDto {
  readonly id: string;
  readonly claimId: string;
  readonly trigger: string;
  readonly claimStatus: string;
  readonly ownerName: string;
  readonly assetId: string;
  readonly assetName: string;
  readonly assetCategoryCode: string;
  readonly assetCategoryName: string;
  readonly availableFrom: string;
  readonly expiresAt: string | null;
  readonly revokedAt: string | null;
  readonly revokedReason: string | null;
  readonly isCurrentlyActive: boolean;
}

export interface ReleaseRevealDto {
  readonly releaseId: string;
  readonly assetId: string;
  readonly assetName: string;
  readonly assetCategoryName: string;
  readonly secret: AssetSecretPayload;
  readonly files: readonly {
    readonly id: string;
    readonly originalName: string;
    readonly mimeType: string;
    readonly sizeBytes: string;
  }[];
}

export function useReleases(): UseQueryResult<PaginatedResult<ReleaseListDto>> {
  return useQuery({
    queryKey: queryKeys.releases,
    queryFn: () => apiRequestPaginated<ReleaseListDto>('/api/v1/releases?limit=50'),
  });
}

/**
 * SEC-WEB-04: Never retain released plaintext secrets in React Query cache.
 */
export function useRevealRelease(): UseMutationResult<ReleaseRevealDto, Error, string> {
  const { runWithStepUp } = useStepUpAction();
  return useMutation({
    gcTime: 0,
    mutationFn: (releaseId: string) =>
      runWithStepUp('Reveal released legacy asset', () =>
        apiRequest<ReleaseRevealDto>(`/api/v1/releases/${encodeURIComponent(releaseId)}/reveal`, {
          method: 'POST',
          body: {},
        }),
      ),
  });
}

export function useDownloadReleaseFile(): UseMutationResult<
  void,
  Error,
  { readonly releaseId: string; readonly fileId: string; readonly originalName: string }
> {
  const { runWithStepUp } = useStepUpAction();
  return useMutation({
    gcTime: 0,
    mutationFn: ({ releaseId, fileId, originalName }) =>
      runWithStepUp('Download released attachment', () =>
        apiDownloadBlob(
          `/api/v1/releases/${encodeURIComponent(releaseId)}/files/${encodeURIComponent(fileId)}`,
          originalName,
        ),
      ),
  });
}
