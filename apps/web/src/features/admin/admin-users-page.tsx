import type { ColumnDef } from '@tanstack/react-table';
import { Shield, Users } from 'lucide-react';
import { type ReactElement, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { ApiError } from '../../api/client.js';
import { useAuth } from '../../app/auth-context.js';
import { DataTable } from '../../components/shared/data-table.js';
import { UserStatusBadge } from '../../components/shared/status-badge.js';
import { Button } from '../../components/ui/button.js';
import { ConfirmDialog } from '../../components/ui/dialog.js';
import {
  AlertBanner,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Select,
  Spinner,
} from '../../components/ui/primitives.js';
import {
  type AdminUserDto,
  useAdminUsers,
  useToggleUserRole,
  useUpdateUserStatus,
} from './hooks.js';

export function AdminUsersPage(): ReactElement {
  const { user: currentUser } = useAuth();
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const query = useAdminUsers({ q, ...(statusFilter ? { status: statusFilter } : {}) });
  const updateStatus = useUpdateUserStatus();
  const toggleRole = useToggleUserRole();

  const [pendingRole, setPendingRole] = useState<{
    readonly userId: string;
    readonly email: string;
    readonly role: 'VERIFIER' | 'ADMIN';
    readonly action: 'grant' | 'revoke';
  } | null>(null);

  const [pendingStatus, setPendingStatus] = useState<{
    readonly userId: string;
    readonly email: string;
    readonly status: 'ACTIVE' | 'LOCKED' | 'DISABLED';
  } | null>(null);

  const columns = useMemo<readonly ColumnDef<AdminUserDto, unknown>[]>(
    () => [
      {
        header: 'User',
        cell: ({ row }) => (
          <div>
            <p className="font-semibold text-slate-900">{row.original.fullName}</p>
            <p className="text-xs text-slate-600">{row.original.email}</p>
          </div>
        ),
      },
      {
        header: 'Status',
        cell: ({ row }) => <UserStatusBadge status={row.original.status} />,
      },
      {
        header: 'Roles',
        cell: ({ row }) => (
          <div className="flex flex-wrap gap-1">
            {row.original.roles.map((r) => (
              <Badge
                key={r}
                variant={r === 'ADMIN' ? 'danger' : r === 'VERIFIER' ? 'indigo' : 'neutral'}
              >
                {r}
              </Badge>
            ))}
          </div>
        ),
      },
      {
        header: 'Actions (+StepUp)',
        cell: ({ row }) => {
          const u = row.original;
          const isSelf = u.id === currentUser?.id;
          const hasVerifier = u.roles.includes('VERIFIER');
          const hasAdmin = u.roles.includes('ADMIN');

          return (
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setPendingRole({
                    userId: u.id,
                    email: u.email,
                    role: 'VERIFIER',
                    action: hasVerifier ? 'revoke' : 'grant',
                  })
                }
              >
                {hasVerifier ? 'Revoke Verifier' : 'Make Verifier'}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setPendingRole({
                    userId: u.id,
                    email: u.email,
                    role: 'ADMIN',
                    action: hasAdmin ? 'revoke' : 'grant',
                  })
                }
              >
                {hasAdmin ? 'Revoke Admin' : 'Make Admin'}
              </Button>
              {!isSelf ? (
                <>
                  {u.status === 'ACTIVE' ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setPendingStatus({
                          userId: u.id,
                          email: u.email,
                          status: 'LOCKED',
                        })
                      }
                    >
                      Lock
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant={u.status === 'ACTIVE' ? 'destructive' : 'outline'}
                    size="sm"
                    onClick={() =>
                      setPendingStatus({
                        userId: u.id,
                        email: u.email,
                        status: u.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE',
                      })
                    }
                  >
                    {u.status === 'ACTIVE' ? 'Disable' : 'Enable'}
                  </Button>
                </>
              ) : null}
            </div>
          );
        },
      },
    ],
    [currentUser?.id],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Admin User Management
          </h1>
          <p className="text-sm text-slate-600">
            Manage account statuses and VERIFIER / ADMIN privileges under step-up verification.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Input
            aria-label="Search users by name or email"
            placeholder="Search email or name..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="w-56"
          />
          <Select
            aria-label="Filter users by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="w-40"
          >
            <option value="">All Statuses</option>
            <option value="ACTIVE">ACTIVE</option>
            <option value="PENDING_VERIFICATION">PENDING</option>
            <option value="LOCKED">LOCKED</option>
            <option value="DISABLED">DISABLED</option>
          </Select>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Users className="h-4 w-4 text-blue-600" aria-hidden="true" />
            Registered Accounts
          </CardTitle>
          <CardDescription>
            Role and account state changes are recorded in the tamper-evident audit log.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {query.isLoading ? (
            <Spinner label="Loading directory..." />
          ) : query.isError ? (
            <AlertBanner tone="danger">{query.error.message}</AlertBanner>
          ) : (
            <DataTable columns={columns} data={query.data?.items ?? []} />
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={pendingRole !== null}
        onOpenChange={(open) => {
          if (!open) setPendingRole(null);
        }}
        title={`${pendingRole?.action === 'grant' ? 'Grant' : 'Revoke'} ${pendingRole?.role ?? ''} Role?`}
        description={`Confirm privilege update for ${pendingRole?.email ?? ''}.`}
        confirmLabel="Confirm Role Change"
        destructive={pendingRole?.action === 'revoke'}
        isPending={toggleRole.isPending}
        onConfirm={async () => {
          if (!pendingRole) return;
          try {
            await toggleRole.mutateAsync(pendingRole);
            toast.success('Role updated.');
          } catch (err: unknown) {
            toast.error(err instanceof ApiError ? err.detail : 'Role update failed.');
          } finally {
            setPendingRole(null);
          }
        }}
      />

      <ConfirmDialog
        open={pendingStatus !== null}
        onOpenChange={(open) => {
          if (!open) setPendingStatus(null);
        }}
        title={`Set Account Status to ${pendingStatus?.status ?? ''}?`}
        description={`Disabling or unlocking ${pendingStatus?.email ?? ''} immediately affects session validity.`}
        confirmLabel="Update Status"
        destructive={pendingStatus?.status !== 'ACTIVE'}
        isPending={updateStatus.isPending}
        onConfirm={async () => {
          if (!pendingStatus) return;
          try {
            await updateStatus.mutateAsync({
              userId: pendingStatus.userId,
              body: { status: pendingStatus.status },
            });
            toast.success('Account status updated.');
          } catch (err: unknown) {
            toast.error(err instanceof ApiError ? err.detail : 'Status update failed.');
          } finally {
            setPendingStatus(null);
          }
        }}
      />

      <AlertBanner tone="info" title="Separation of Duties">
        <span className="inline-flex items-center gap-1.5">
          <Shield className="h-3.5 w-3.5" aria-hidden="true" />
          Administrators manage accounts, issuers, and audit integrity — they cannot approve or
          inspect encrypted vault secrets.
        </span>
      </AlertBanner>
    </div>
  );
}
