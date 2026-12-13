import { zodResolver } from '@hookform/resolvers/zod';
import {
  type CreateClaimRequest,
  createClaimRequestSchema,
  triggerEventSchema,
} from '@legacy/shared';
import { ArrowLeft, FileCheck2 } from 'lucide-react';
import { type ReactElement, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ApiError } from '../../api/client.js';
import { Button } from '../../components/ui/button.js';
import {
  AlertBanner,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Label,
  Select,
  Spinner,
} from '../../components/ui/primitives.js';
import { useDesignations } from '../contacts/index.js';
import { useCreateClaim } from './hooks.js';

export function ClaimCreatePage(): ReactElement {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const designationsQuery = useDesignations();
  const createClaim = useCreateClaim();
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm({
    resolver: zodResolver(createClaimRequestSchema),
    defaultValues: {
      contactId: searchParams.get('contactId') ?? '',
      trigger: 'DEATH' as const,
    },
  });

  const onSubmit = async (values: CreateClaimRequest): Promise<void> => {
    setFormError(null);
    try {
      const created = await createClaim.mutateAsync(values);
      toast.success('Draft claim started. Next: upload official supporting documents.');
      void navigate(`/claims/${created.id}`, { replace: true });
    } catch (err: unknown) {
      setFormError(err instanceof ApiError ? err.detail : 'Could not create claim.');
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex items-center gap-3">
        <Button asChild variant="outline" size="sm">
          <Link to="/claims">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Claims
          </Link>
        </Button>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">File a Legacy Claim</h1>
      </div>

      {designationsQuery.isLoading ? (
        <Spinner label="Loading designations..." />
      ) : (designationsQuery.data?.length ?? 0) === 0 ? (
        <EmptyState
          title="No eligible designations found"
          description="You can only file claims for vault owners who designated your verified email address."
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <FileCheck2 className="h-4 w-4 text-blue-600" aria-hidden="true" />
              Select Designation &amp; Trigger
            </CardTitle>
            <CardDescription>
              Claims start in Draft mode so you can upload encrypted PDF/image certificates before
              submitting.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
              className="space-y-4"
              noValidate
            >
              {formError ? <AlertBanner tone="danger">{formError}</AlertBanner> : null}

              <div className="space-y-1.5">
                <Label htmlFor="claim-designation">Vault Owner Designation</Label>
                <Select id="claim-designation" {...form.register('contactId')}>
                  <option value="">Select owner designation...</option>
                  {(designationsQuery.data ?? []).map((d) => (
                    <option key={d.contactId} value={d.contactId}>
                      {d.ownerName} ({d.relationship.replace('_', ' ')})
                    </option>
                  ))}
                </Select>
                {form.formState.errors.contactId ? (
                  <p className="text-xs text-red-600">{form.formState.errors.contactId.message}</p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="claim-trigger">Claim Trigger Event</Label>
                <Select id="claim-trigger" {...form.register('trigger')}>
                  {triggerEventSchema.options.map((t) => (
                    <option key={t} value={t}>
                      {t === 'DEATH'
                        ? 'Death Certificate (Permanent / Policy Release)'
                        : 'Incapacity / Guardian Access (Time-Boxed Release)'}
                    </option>
                  ))}
                </Select>
              </div>

              <AlertBanner tone="info" title="What happens next">
                1) Upload verified certificates (PDF/PNG/JPEG) · 2) Automated OCR &amp; QR checks
                run · 3) Independent verifier reviews · 4) Mandatory owner waiting period before
                policy release.
              </AlertBanner>

              <Button type="submit" className="w-full" disabled={createClaim.isPending}>
                {createClaim.isPending ? 'Creating Draft...' : 'Create Draft & Upload Documents'}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
