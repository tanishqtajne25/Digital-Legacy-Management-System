import { type UseQueryResult, useQuery } from '@tanstack/react-query';
import { type PaginatedResult, apiRequestPaginated } from '../../api/client.js';
import { queryKeys } from '../../api/query-keys.js';

export interface AuditRowDto {
  readonly id: string;
  readonly occurredAt: string;
  readonly actorUserId: string | null;
  readonly action: string;
  readonly entityType: string | null;
  readonly entityId: string | null;
  readonly ip: string | null;
  readonly userAgent: string | null;
  readonly metadata: unknown;
}

export function useMyAudit(filter?: {
  readonly action?: string;
  readonly cursor?: string;
}): UseQueryResult<PaginatedResult<AuditRowDto>> {
  const params = new URLSearchParams({ limit: '25' });
  if (filter?.action?.trim()) params.set('action', filter.action.trim());
  if (filter?.cursor) params.set('cursor', filter.cursor);

  return useQuery({
    queryKey: [...queryKeys.auditMy, filter?.action ?? '', filter?.cursor ?? 'first'],
    queryFn: () => apiRequestPaginated<AuditRowDto>(`/api/v1/audit?${params.toString()}`),
  });
}
