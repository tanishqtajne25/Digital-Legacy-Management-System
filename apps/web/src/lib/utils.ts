import type { ProblemDetails } from '@legacy/shared';
import { type ClassValue, clsx } from 'clsx';
import type { FieldPath, FieldValues, UseFormSetError } from 'react-hook-form';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function getInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return 'DL';
  }
  const first = parts[0]?.charAt(0) ?? '';
  const second = parts.length > 1 ? (parts.at(-1)?.charAt(0) ?? '') : '';
  return (first + second).toUpperCase() || 'DL';
}

/**
 * Copies sensitive text to the clipboard and attempts to clear it after 30s (SEC-WEB-04).
 */
export async function copyWithAutoClear(text: string, clearAfterMs = 30_000): Promise<void> {
  if (!navigator.clipboard) {
    return;
  }
  await navigator.clipboard.writeText(text);
  window.setTimeout(() => {
    void navigator.clipboard?.writeText('').catch(() => undefined);
  }, clearAfterMs);
}

/**
 * Maps RFC 9457 `problem+json` validation errors (`body.email` -> `email`) onto React Hook Form.
 */
export function applyProblemErrors<TFieldValues extends FieldValues>(
  problem: ProblemDetails,
  setError: UseFormSetError<TFieldValues>,
): void {
  if (!problem.errors) {
    return;
  }
  for (const item of problem.errors) {
    const cleanField = item.field.replace(/^body\./, '').replace(/^query\./, '');
    if (cleanField) {
      setError(cleanField as FieldPath<TFieldValues>, {
        type: 'server',
        message: item.message,
      });
    }
  }
}
