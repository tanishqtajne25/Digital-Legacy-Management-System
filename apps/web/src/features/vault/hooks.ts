import type {
  CreateAssetRequest,
  CreateGrantRequest,
  UpdateAssetRequest,
  UpdateGrantRequest,
} from '@legacy/shared';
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
import type {
  AssetCategoryDto,
  AssetDetailDto,
  AssetFileSummaryDto,
  AssetGrantDto,
  AssetListItemDto,
  AssetRevealDto,
} from './types.js';

export function useAssetCategories(): UseQueryResult<readonly AssetCategoryDto[]> {
  return useQuery({
    queryKey: queryKeys.assetCategories,
    queryFn: () => apiRequest<readonly AssetCategoryDto[]>('/api/v1/asset-categories'),
  });
}

export function useAssets(cursor?: string): UseQueryResult<PaginatedResult<AssetListItemDto>> {
  const qs = cursor ? `?limit=50&cursor=${encodeURIComponent(cursor)}` : '?limit=50';
  return useQuery({
    queryKey: [...queryKeys.assets, cursor ?? 'first'],
    queryFn: () => apiRequestPaginated<AssetListItemDto>(`/api/v1/assets${qs}`),
  });
}

export function useAssetDetail(assetId: string): UseQueryResult<AssetDetailDto> {
  return useQuery({
    queryKey: queryKeys.assetDetail(assetId),
    queryFn: () => apiRequest<AssetDetailDto>(`/api/v1/assets/${encodeURIComponent(assetId)}`),
    enabled: Boolean(assetId),
  });
}

export function useAssetGrants(assetId: string): UseQueryResult<readonly AssetGrantDto[]> {
  return useQuery({
    queryKey: queryKeys.assetGrants(assetId),
    queryFn: () =>
      apiRequest<readonly AssetGrantDto[]>(`/api/v1/assets/${encodeURIComponent(assetId)}/grants`),
    enabled: Boolean(assetId),
  });
}

export function useCreateAsset(): UseMutationResult<AssetDetailDto, Error, CreateAssetRequest> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateAssetRequest) =>
      apiRequest<AssetDetailDto>('/api/v1/assets', { method: 'POST', body }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: queryKeys.assets });
    },
  });
}

export function useUpdateAsset(
  assetId: string,
): UseMutationResult<AssetDetailDto, Error, UpdateAssetRequest> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateAssetRequest) =>
      apiRequest<AssetDetailDto>(`/api/v1/assets/${encodeURIComponent(assetId)}`, {
        method: 'PATCH',
        body,
      }),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.assets }),
        qc.invalidateQueries({ queryKey: queryKeys.assetDetail(assetId) }),
      ]);
    },
  });
}

export function useDeleteAsset(assetId: string): UseMutationResult<void, Error, void> {
  const qc = useQueryClient();
  const { runWithStepUp } = useStepUpAction();
  return useMutation({
    mutationFn: () =>
      runWithStepUp('Delete encrypted vault asset', () =>
        apiRequest<void>(`/api/v1/assets/${encodeURIComponent(assetId)}`, { method: 'DELETE' }),
      ),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: queryKeys.assets });
    },
  });
}

/**
 * SEC-WEB-04: gcTime: 0 guarantees decrypted secrets are never retained in React Query cache.
 */
export function useRevealAsset(assetId: string): UseMutationResult<AssetRevealDto, Error, void> {
  const { runWithStepUp } = useStepUpAction();
  return useMutation({
    gcTime: 0,
    mutationFn: () =>
      runWithStepUp('Reveal encrypted asset secret', () =>
        apiRequest<AssetRevealDto>(`/api/v1/assets/${encodeURIComponent(assetId)}/reveal`, {
          method: 'POST',
          body: {},
        }),
      ),
  });
}

export function useUploadAssetFile(
  assetId: string,
): UseMutationResult<AssetFileSummaryDto, Error, File> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => {
      const formData = new FormData();
      formData.append('file', file);
      return apiUpload<AssetFileSummaryDto>(
        `/api/v1/assets/${encodeURIComponent(assetId)}/files`,
        formData,
      );
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: queryKeys.assetDetail(assetId) });
    },
  });
}

export function useDownloadAssetFile(
  assetId: string,
): UseMutationResult<void, Error, { readonly fileId: string; readonly originalName: string }> {
  const { runWithStepUp } = useStepUpAction();
  return useMutation({
    gcTime: 0,
    mutationFn: ({ fileId, originalName }) =>
      runWithStepUp('Download encrypted attachment', () =>
        apiDownloadBlob(
          `/api/v1/assets/${encodeURIComponent(assetId)}/files/${encodeURIComponent(fileId)}`,
          originalName,
        ),
      ),
  });
}

export function useDeleteAssetFile(assetId: string): UseMutationResult<void, Error, string> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (fileId: string) =>
      apiRequest<void>(
        `/api/v1/assets/${encodeURIComponent(assetId)}/files/${encodeURIComponent(fileId)}`,
        { method: 'DELETE' },
      ),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: queryKeys.assetDetail(assetId) });
    },
  });
}

export function useCreateGrant(
  assetId: string,
): UseMutationResult<AssetGrantDto, Error, CreateGrantRequest> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateGrantRequest) =>
      apiRequest<AssetGrantDto>(`/api/v1/assets/${encodeURIComponent(assetId)}/grants`, {
        method: 'POST',
        body,
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: queryKeys.assetGrants(assetId) });
    },
  });
}

export function useUpdateGrant(
  assetId: string,
): UseMutationResult<
  AssetGrantDto,
  Error,
  { readonly grantId: string; readonly body: UpdateGrantRequest }
> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ grantId, body }) =>
      apiRequest<AssetGrantDto>(`/api/v1/grants/${encodeURIComponent(grantId)}`, {
        method: 'PATCH',
        body,
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: queryKeys.assetGrants(assetId) });
    },
  });
}

export function useDeleteGrant(assetId: string): UseMutationResult<void, Error, string> {
  const qc = useQueryClient();
  const { runWithStepUp } = useStepUpAction();
  return useMutation({
    mutationFn: (grantId: string) =>
      runWithStepUp('Delete release grant rule', () =>
        apiRequest<void>(`/api/v1/grants/${encodeURIComponent(grantId)}`, { method: 'DELETE' }),
      ),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: queryKeys.assetGrants(assetId) });
    },
  });
}
