import type { ColumnDef } from '@tanstack/react-table';
import { CheckCircle2, ShieldAlert, ShieldCheck } from 'lucide-react';
import { type ReactElement, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { ApiError } from '../../api/client.js';
import { DataTable } from '../../components/shared/data-table.js';
import { Button } from '../../components/ui/button.js';
import {
  AlertBanner,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Spinner,
} from '../../components/ui/primitives.js';
import type { AuditRowDto } from '../audit/index.js';
import { useAdminAudit, useVerifyAuditChain } from './hooks.js';

export function AdminAuditPage(): ReactElement {
  const [actionFilter, setActionFilter] = useState('');
  const [cursor, setCursor] = useState<string | undefined>(undefined);

  const query = useAdminAudit({ action: actionFilter, ...(cursor ? { cursor } : {}) });
  const verifyChain = useVerifyAuditChain();

  const columns = useMemo<readonly ColumnDef<AuditRowDto, unknown>[]>(
    () => [
      {
        header: 'ID',
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.id}</span>,
      },
      {
        header: 'Timestamp',
        accessorFn: (row) => new Date(row.occurredAt).toLocaleString(),
      },
      {
        header: 'Actor',
        cell: ({ row }) => (
          <span className="font-mono text-xs text-slate-500">
            {row.original.actorUserId ? row.original.actorUserId.slice(0, 8) : 'system'}
          </span>
        ),
      },
      {
        header: 'Action',
        cell: ({ row }) => <Badge variant="indigo">{row.original.action}</Badge>,
      },
      {
        header: 'Target',
        cell: ({ row }) => (
          <span className="font-mono text-xs text-slate-500">{row.original.entityType ?? '—'}</span>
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
            System Audit &amp; Chain Integrity
          </h1>
          <p className="text-sm text-slate-500">
            Global append-only audit log with SHA-256 hash-chain verification.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label="Filter global audit action"
            placeholder="Filter action..."
            value={actionFilter}
            onChange={(e) => {
              setCursor(undefined);
              setActionFilter(e.target.value);
            }}
            className="w-56"
          />
          <Button
            type="button"
            disabled={verifyChain.isPending}
            onClick={() =>
              void verifyChain
                .mutateAsync()
                .catch((err: unknown) =>
                  toast.error(err instanceof ApiError ? err.detail : 'Chain verification failed.'),
                )
            }
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            {verifyChain.isPending ? 'Verifying...' : 'Verify Hash Chain'}
          </Button>
        </div>
      </div>

      {verifyChain.data ? (
        <AlertBanner
          tone={verifyChain.data.valid ? 'success' : 'danger'}
          title={
            verifyChain.data.valid
              ? `Hash Chain Intact (${String(verifyChain.data.checkedCount)} entries verified)`
              : `Hash Chain Integrity Broken at #${verifyChain.data.brokenAtId ?? 'unknown'}`
          }
        >
          <span className="inline-flex items-center gap-1.5">
            {verifyChain.data.valid ? (
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ShieldAlert className="h-4 w-4" aria-hidden="true" />
            )}
            {verifyChain.data.valid
              ? 'Every sequential prevHash -> SHA-256(record) link verified cleanly.'
              : (verifyChain.data.reason ?? 'Tampering detected in audit_log.')}
          </span>
        </AlertBanner>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Global Audit Stream</CardTitle>
          <CardDescription>Immutable security events across the platform.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {query.isLoading ? (
            <Spinner label="Loading global audit events..." />
          ) : query.isError ? (
            <AlertBanner tone="danger">{query.error.message}</AlertBanner>
          ) : (
            <>
              <DataTable columns={columns} data={query.data?.items ?? []} />
              <div className="flex items-center justify-end gap-2">
                {cursor ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setCursor(undefined)}
                  >
                    First Page
                  </Button>
                ) : null}
                {query.data?.nextCursor ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setCursor(query.data?.nextCursor)}
                  >
                    Next Page
                  </Button>
                ) : null}
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
