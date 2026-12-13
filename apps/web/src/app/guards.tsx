import type { RoleName } from '@legacy/shared';
import type { ReactElement } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { Spinner } from '../components/ui/primitives.js';
import { useAuth } from './auth-context.js';

export function RequireAuth({
  allowPreMfa = false,
}: {
  readonly allowPreMfa?: boolean;
}): ReactElement {
  const { isBootstrapping, isAuthenticated, mfaCompleted, wasLoggedOut } = useAuth();
  const location = useLocation();

  if (isBootstrapping) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f6f8fc]">
        <Spinner label="Restoring secure session..." />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <Navigate
        to="/login"
        replace
        {...(wasLoggedOut ? {} : { state: { from: location.pathname } })}
      />
    );
  }

  if (!mfaCompleted && !allowPreMfa) {
    return <Navigate to="/mfa-setup" replace />;
  }

  if (mfaCompleted && allowPreMfa) {
    return <Navigate to="/dashboard" replace />;
  }

  return <Outlet />;
}

export function RequireRole({ roles }: { readonly roles: readonly RoleName[] }): ReactElement {
  const { user } = useAuth();

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  const permitted = roles.some((role) => user.roles.includes(role));
  if (!permitted) {
    return <Navigate to="/dashboard" replace />;
  }

  return <Outlet />;
}

export function PublicOnlyRoute(): ReactElement {
  const { isBootstrapping, isAuthenticated, mfaCompleted } = useAuth();

  if (isBootstrapping) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f6f8fc]">
        <Spinner label="Checking session..." />
      </div>
    );
  }

  if (isAuthenticated && mfaCompleted) {
    return <Navigate to="/dashboard" replace />;
  }

  if (isAuthenticated && !mfaCompleted) {
    return <Navigate to="/mfa-setup" replace />;
  }

  return <Outlet />;
}
