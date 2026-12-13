import type {
  CreateContactRequest,
  RelationshipKindDto,
  TriggerEventDto,
  UpdateContactRequest,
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

export interface ContactDto {
  readonly id: string;
  readonly fullName: string;
  readonly email: string;
  readonly relationship: RelationshipKindDto;
  readonly createdAt: string;
}

export interface DesignationDto {
  readonly contactId: string;
  readonly ownerName: string;
  readonly relationship: RelationshipKindDto;
  readonly createdAt: string;
  readonly grantsSummary: {
    readonly totalGrants: number;
    readonly triggers: readonly TriggerEventDto[];
  };
}

export function useContacts(): UseQueryResult<PaginatedResult<ContactDto>> {
  return useQuery({
    queryKey: queryKeys.contacts,
    queryFn: () => apiRequestPaginated<ContactDto>('/api/v1/contacts?limit=50'),
  });
}

export function useDesignations(): UseQueryResult<readonly DesignationDto[]> {
  return useQuery({
    queryKey: queryKeys.designations,
    queryFn: () => apiRequest<readonly DesignationDto[]>('/api/v1/me/designations'),
  });
}

export function useCreateContact(): UseMutationResult<ContactDto, Error, CreateContactRequest> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateContactRequest) =>
      apiRequest<ContactDto>('/api/v1/contacts', { method: 'POST', body }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: queryKeys.contacts });
    },
  });
}

export function useUpdateContact(): UseMutationResult<
  ContactDto,
  Error,
  { readonly id: string; readonly body: UpdateContactRequest }
> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }) =>
      apiRequest<ContactDto>(`/api/v1/contacts/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body,
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: queryKeys.contacts });
    },
  });
}

export function useDeleteContact(): UseMutationResult<void, Error, string> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiRequest<void>(`/api/v1/contacts/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: queryKeys.contacts });
    },
  });
}
