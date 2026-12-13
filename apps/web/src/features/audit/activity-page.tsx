import type { ColumnDef } from '@tanstack/react-table';
import { ShieldCheck } from 'lucide-react';
import { type ReactElement, useMemo, useState } from 'react';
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
import { type AuditRowDto, useMyAudit } from './hooks.js';

export function ActivityPage(): ReactElement {
  const [actionFilter, setActionFilter] = useState('');
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const query = useMyAudit({ action: actionFilter, ...(cursor ? { cursor } : {}) });

  const columns = useMemo<readonly ColumnDef<AuditRowDto, unknown>[]>(
    () => [
      {
        header: 'Timestamp (UTC)',
        accessorFn: (row) => new Date(row.occurredAt).toLocaleString(),
      },
      {
        header: 'Action',
        cell: ({ row }) => <Badge variant="indigo">{row.original.action}</Badge>,
      },
      {
        header: 'Target',
        cell: ({ row }) =>
          row.original.entityType ? (
            <span className="font-mono text-xs text-slate-600">
              {row.original.entityType}
              {row.original.entityId ? `:${row.original.entityId.slice(0, 8)}` : ''}
            </span>
          ) : (
            <span className="text-slate-400">—</span>
          ),
      },
      {
        header: 'IP Address',
        cell: ({ row }) => (
          <span className="font-mono text-xs text-slate-500">{row.original.ip ?? '—'}</span>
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
            Audit &amp; Activity Log
          </h1>
          <p className="text-sm text-slate-500">
            Append-only, hash-chained trail of security and vault actions on your account.
          </p>
        </div>
        <div className="w-full sm:w-64">
          <Input
            aria-label="Filter by exact audit action"
            placeholder="Filter action (e.g. auth.login.mfa)..."
            value={actionFilter}
            onChange={(e) => {
              setCursor(undefined);
              setActionFilter(e.target.value);
            }}
          />
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            Security Event History
          </CardTitle>
          <CardDescription>Most recent events appear first.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {query.isLoading ? (
            <div className="flex justify-center py-8">
              <Spinner label="Loading activity log..." />
            </div>
          ) : query.isError ? (
            <AlertBanner tone="danger">{query.error.message}</AlertBanner>
          ) : (
            <>
              <DataTable
                columns={columns}
                data={query.data?.items ?? []}
                emptyMessage="No security events match that filter."
              />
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
