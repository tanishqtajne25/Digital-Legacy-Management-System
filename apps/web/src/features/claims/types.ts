import type { ClaimStatusDto, DocumentTypeDto, TriggerEventDto } from '@legacy/shared';

export interface ClaimListItemDto {
  readonly id: string;
  readonly contactId: string;
  readonly trigger: TriggerEventDto;
  readonly status: ClaimStatusDto;
  readonly ownerName: string;
  readonly submittedAt: string | null;
  readonly waitingPeriodEndsAt: string | null;
  readonly decidedAt: string | null;
  readonly decisionNote: string | null;
  readonly createdAt: string;
}

export interface ClaimDocumentDto {
  readonly id: string;
  readonly docType: DocumentTypeDto;
  readonly originalName: string;
  readonly mimeType: string;
  readonly sizeBytes: string;
  readonly uploadedAt: string;
  readonly hasDuplicateContent: boolean;
  readonly verifications: readonly {
    readonly id: string;
    readonly method: 'OCR' | 'QR' | 'SIGNATURE' | 'MANUAL';
    readonly result: 'PASS' | 'FAIL' | 'INCONCLUSIVE';
    readonly confidence: number | null;
    readonly details: unknown;
    readonly createdAt: string;
  }[];
}

export interface ClaimVerificationSummaryDto {
  readonly advisoryOnly: true;
  readonly advisoryStatus: 'STRONG_PASS' | 'NEEDS_REVIEW' | 'FLAGGED';
  readonly totalDocuments: number;
  readonly duplicateDocuments: number;
  readonly passCount: number;
  readonly failCount: number;
  readonly inconclusiveCount: number;
  readonly avgConfidence: number | null;
}

export interface ClaimDetailDto extends ClaimListItemDto {
  readonly documents?: readonly ClaimDocumentDto[] | undefined;
  readonly verificationSummary?: ClaimVerificationSummaryDto | undefined;
}
