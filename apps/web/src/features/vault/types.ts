import type { AssetSecretPayload, RelationshipKindDto, TriggerEventDto } from '@legacy/shared';

export interface AssetCategoryDto {
  readonly id: number;
  readonly code: string;
  readonly name: string;
}

export interface AssetListItemDto {
  readonly id: string;
  readonly categoryId: number;
  readonly categoryCode: string;
  readonly categoryName: string;
  readonly name: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface AssetFileSummaryDto {
  readonly id: string;
  readonly originalName: string;
  readonly mimeType: string;
  readonly sizeBytes: string;
  readonly createdAt: string;
}

export interface AssetDetailDto extends AssetListItemDto {
  readonly files: readonly AssetFileSummaryDto[];
}

export interface AssetRevealDto {
  readonly id: string;
  readonly secret: AssetSecretPayload;
}

export interface AssetGrantDto {
  readonly id: string;
  readonly assetId: string;
  readonly contactId: string;
  readonly contactName: string;
  readonly contactEmail: string;
  readonly relationship: RelationshipKindDto;
  readonly trigger: TriggerEventDto;
  readonly delayDays: number;
  readonly accessDays: number | null;
  readonly createdAt: string;
}
