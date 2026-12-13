import { claimStatusSchema } from '@legacy/shared';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowRight, FileCheck2 } from 'lucide-react';
import { type ReactElement, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { DataTable } from '../../components/shared/data-table.js';
import { ClaimStatusBadge, TriggerBadge } from '../../components/shared/status-badge.js';
import { Button } from '../../components/ui/button.js';
import {
  AlertBanner,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Select,
  Spinner,
} from '../../components/ui/primitives.js';
import type { ClaimListItemDto } from '../claims/types.js';
import { useVerifierQueue } from './hooks.js';

export function VerifierQueuePage(): ReactElement {
  const [statusFilter, setStatusFilter] = useState<string>('');
  const queueQuery = useVerifierQueue(statusFilter || undefined);

  const columns = useMemo<readonly ColumnDef<ClaimListItemDto, unknown>[]>(
    () => [
      {
        header: 'Claim',
        cell: ({ row }) => (
          <span className="font-mono text-xs font-semibold text-blue-700">
            #{row.original.id.slice(0, 8)}
          </span>
        ),
      },
      { header: 'Owner', accessorKey: 'ownerName' },
      {
        header: 'Trigger',
        cell: ({ row }) => <TriggerBadge trigger={row.original.trigger} />,
      },
      {
        header: 'Status',
        cell: ({ row }) => <ClaimStatusBadge status={row.original.status} />,
      },
      {
        header: 'Submitted',
        cell: ({ row }) => (
          <span className="text-xs text-slate-500">
            {row.original.submittedAt
              ? new Date(row.original.submittedAt).toLocaleString()
              : 'Not submitted'}
          </span>
        ),
      },
      {
        header: 'Review',
        cell: ({ row }) => (
          <Button asChild variant="outline" size="sm">
            <Link to={`/verifier/claims/${row.original.id}`}>
              Inspect Dossier
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </Button>
        ),
      },
    ],
    [],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Verifier Review Queue
          </h1>
          <p className="text-sm text-slate-500">
            Independent human review of claim evidence with strict separation of duties.
          </p>
        </div>

        <div className="w-56">
          <Select
            aria-label="Filter queue by claim status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">All Reviewable Claims</option>
            {claimStatusSchema.options.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </Select>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <FileCheck2 className="h-4 w-4 text-blue-600" aria-hidden="true" />
            Claims Requiring Action
          </CardTitle>
          <CardDescription>
            Automated OCR/QR/signature checks are advisory only — final decisions require your
            review.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {queueQuery.isLoading ? (
            <div className="flex justify-center py-8">
              <Spinner label="Loading verifier queue..." />
            </div>
          ) : queueQuery.isError ? (
            <AlertBanner tone="danger">{queueQuery.error.message}</AlertBanner>
          ) : (
            <DataTable
              columns={columns}
              data={queueQuery.data?.items ?? []}
              emptyMessage="No claims currently queued for review."
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
