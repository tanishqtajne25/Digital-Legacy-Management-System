import { zodResolver } from '@hookform/resolvers/zod';
import {
  type ChangePasswordRequest,
  type UpdateMeRequest,
  changePasswordRequestSchema,
  updateMeRequestSchema,
} from '@legacy/shared';
import { KeyRound, Laptop, LogOut, ShieldCheck, Trash2 } from 'lucide-react';
import { type ReactElement, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ApiError, apiRequest } from '../../api/client.js';
import { useAuth } from '../../app/auth-context.js';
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
  Label,
  Spinner,
} from '../../components/ui/primitives.js';
import { applyProblemErrors, copyWithAutoClear } from '../../lib/utils.js';
import {
  useChangePassword,
  useDisableMfa,
  useRegenerateRecoveryCodes,
  useRevokeSession,
  useSessions,
  useUpdateProfile,
} from './hooks.js';

export function SecuritySettingsPage(): ReactElement {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const sessionsQuery = useSessions();
  const updateProfile = useUpdateProfile(false);
  const changePassword = useChangePassword();
  const regenerateCodes = useRegenerateRecoveryCodes();
  const disableMfa = useDisableMfa();
  const revokeSession = useRevokeSession();

  const [newCodes, setNewCodes] = useState<readonly string[] | null>(null);
  const [confirmDisableMfa, setConfirmDisableMfa] = useState(false);

  const profileForm = useForm({
    resolver: zodResolver(updateMeRequestSchema),
    defaultValues: {
      fullName: user?.fullName ?? '',
      phone: user?.phone ?? null,
    },
  });

  const passwordForm = useForm({
    resolver: zodResolver(changePasswordRequestSchema),
    defaultValues: { currentPassword: '', newPassword: '' },
  });

  const isPrivileged =
    Boolean(user?.roles.includes('VERIFIER')) || Boolean(user?.roles.includes('ADMIN'));

  const onProfileSave = async (values: UpdateMeRequest): Promise<void> => {
    try {
      await updateProfile.mutateAsync({
        fullName: values.fullName,
        phone: values.phone && values.phone.length > 0 ? values.phone : null,
      });
      toast.success('Profile updated.');
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        applyProblemErrors(err.toProblemDetails(), profileForm.setError);
        toast.error(err.detail);
      } else {
        toast.error('Could not update profile.');
      }
    }
  };

  const onPasswordSave = async (values: ChangePasswordRequest): Promise<void> => {
    try {
      const res = await changePassword.mutateAsync(values);
      passwordForm.reset({ currentPassword: '', newPassword: '' });
      toast.success(res.message);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        applyProblemErrors(err.toProblemDetails(), passwordForm.setError);
        toast.error(err.detail);
      } else {
        toast.error('Password update failed.');
      }
    }
  };

  const handleLogoutAll = async (): Promise<void> => {
    try {
      await apiRequest('/api/v1/auth/logout-all', { method: 'POST', body: {} });
      await logout();
      toast.success('All sessions revoked.');
      void navigate('/login', { replace: true });
    } catch (err: unknown) {
      toast.error(err instanceof ApiError ? err.detail : 'Failed to sign out everywhere.');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Security Settings</h1>
        <p className="text-sm text-slate-600">
          Manage your profile, password, two-factor recovery codes, and active login sessions.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Account Profile</CardTitle>
            <CardDescription>{user?.email}</CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={(e) => void profileForm.handleSubmit(onProfileSave)(e)}
              className="space-y-4"
            >
              <div className="space-y-1.5">
                <Label htmlFor="prof-name">Full Name</Label>
                <Input id="prof-name" {...profileForm.register('fullName')} />
                {profileForm.formState.errors.fullName ? (
                  <p className="text-xs text-red-600">
                    {profileForm.formState.errors.fullName.message}
                  </p>
                ) : null}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="prof-phone">Phone (optional)</Label>
                <Input
                  id="prof-phone"
                  type="tel"
                  {...profileForm.register('phone', {
                    setValueAs: (v: unknown) =>
                      typeof v === 'string' && v.trim().length > 0 ? v.trim() : null,
                  })}
                />
                {profileForm.formState.errors.phone ? (
                  <p className="text-xs text-red-600">
                    {profileForm.formState.errors.phone.message}
                  </p>
                ) : null}
              </div>
              <Button type="submit" disabled={updateProfile.isPending}>
                Save Profile
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <KeyRound className="h-4 w-4 text-blue-600" aria-hidden="true" />
              Change Password (+StepUp)
            </CardTitle>
            <CardDescription>
              Changing your password automatically revokes all other active sessions.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={(e) => void passwordForm.handleSubmit(onPasswordSave)(e)}
              className="space-y-4"
            >
              <div className="space-y-1.5">
                <Label htmlFor="sec-cur-pw">Current Password</Label>
                <Input
                  id="sec-cur-pw"
                  type="password"
                  autoComplete="current-password"
                  {...passwordForm.register('currentPassword')}
                />
                {passwordForm.formState.errors.currentPassword ? (
                  <p className="text-xs text-red-600">
                    {passwordForm.formState.errors.currentPassword.message}
                  </p>
                ) : null}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sec-new-pw">New Password</Label>
                <Input
                  id="sec-new-pw"
                  type="password"
                  autoComplete="new-password"
                  {...passwordForm.register('newPassword')}
                />
                {passwordForm.formState.errors.newPassword ? (
                  <p className="text-xs text-red-600">
                    {passwordForm.formState.errors.newPassword.message}
                  </p>
                ) : null}
              </div>
              <Button type="submit" disabled={changePassword.isPending}>
                Update Password
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                Two-Factor Authentication &amp; Recovery Codes
              </CardTitle>
              <CardDescription>
                TOTP MFA is required before managing vault secrets. Generating new recovery codes
                invalidates unused prior codes.
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={regenerateCodes.isPending}
                onClick={() =>
                  void regenerateCodes
                    .mutateAsync()
                    .then((res) => {
                      setNewCodes(res.recoveryCodes);
                      toast.success('New recovery codes generated.');
                    })
                    .catch((err: unknown) =>
                      toast.error(err instanceof ApiError ? err.detail : 'Failed.'),
                    )
                }
              >
                Regenerate Recovery Codes (+StepUp)
              </Button>
              {!isPrivileged && user?.mfaEnabled ? (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={() => setConfirmDisableMfa(true)}
                >
                  Disable MFA
                </Button>
              ) : null}
            </div>
          </div>
        </CardHeader>
        {newCodes ? (
          <CardContent className="space-y-3">
            <AlertBanner tone="warning" title="Shown Once — Store Offline">
              <div className="mt-2 grid grid-cols-2 gap-2 font-mono text-xs sm:grid-cols-5">
                {newCodes.map((c) => (
                  <span key={c} className="rounded bg-white px-2 py-1 text-center">
                    {c}
                  </span>
                ))}
              </div>
            </AlertBanner>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                void copyWithAutoClear(newCodes.join('\n'), 30_000);
                toast.success('Copied recovery codes (auto-clears in 30s)');
              }}
            >
              Copy Codes
            </Button>
          </CardContent>
        ) : null}
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Laptop className="h-4 w-4 text-blue-600" aria-hidden="true" />
                Active Sessions
              </CardTitle>
              <CardDescription>Review and revoke signed-in browser sessions.</CardDescription>
            </div>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => void handleLogoutAll()}
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              Sign Out All Devices
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {sessionsQuery.isLoading ? (
            <Spinner label="Loading sessions..." />
          ) : (
            <ul className="divide-y divide-slate-100">
              {(sessionsQuery.data?.items ?? []).map((sess) => (
                <li
                  key={sess.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-slate-900">
                        {sess.userAgent ?? 'Browser Session'}
                      </span>
                      {sess.isCurrent ? <Badge variant="success">Current</Badge> : null}
                    </div>
                    <p className="text-xs text-slate-600">
                      IP {sess.ip ?? 'unknown'} · Started{' '}
                      {new Date(sess.createdAt).toLocaleString()}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={revokeSession.isPending}
                    onClick={() =>
                      void revokeSession
                        .mutateAsync(sess.id)
                        .then(() => toast.success('Session revoked.'))
                        .catch((err: unknown) =>
                          toast.error(
                            err instanceof ApiError ? err.detail : 'Failed to revoke session.',
                          ),
                        )
                    }
                  >
                    <Trash2 className="h-3.5 w-3.5 text-red-500" aria-hidden="true" />
                    Revoke
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={confirmDisableMfa}
        onOpenChange={setConfirmDisableMfa}
        title="Disable Two-Factor Authentication?"
        description="You will lose access to encrypted vault operations until MFA is re-enrolled."
        confirmLabel="Disable MFA"
        destructive
        isPending={disableMfa.isPending}
        onConfirm={async () => {
          try {
            await disableMfa.mutateAsync();
            toast.info('MFA disabled. Re-enroll before managing vault assets.');
            void navigate('/mfa-setup', { replace: true });
          } catch (err: unknown) {
            toast.error(err instanceof ApiError ? err.detail : 'Failed to disable MFA.');
          } finally {
            setConfirmDisableMfa(false);
          }
        }}
      />
    </div>
  );
}
