import { zodResolver } from '@hookform/resolvers/zod';
import {
  type LoginMfaRequest,
  type LoginRequest,
  loginMfaRequestSchema,
  loginRequestSchema,
} from '@legacy/shared';
import { LockKeyhole, ShieldCheck } from 'lucide-react';
import { type ReactElement, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ApiError, apiRequest } from '../../api/client.js';
import { useAuth } from '../../app/auth-context.js';
import { Button } from '../../components/ui/button.js';
import {
  AlertBanner,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from '../../components/ui/primitives.js';
import { applyProblemErrors } from '../../lib/utils.js';

type LoginApiResponse =
  | { readonly mfaRequired: true; readonly mfaToken: string }
  | { readonly mfaRequired: false; readonly mfaSetupRequired: true; readonly accessToken: string };

export function LoginPage(): ReactElement {
  const { establishSession } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const fromPath = (location.state as { from?: string } | null)?.from ?? '/dashboard';

  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [useRecovery, setUseRecovery] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const credentialsForm = useForm({
    resolver: zodResolver(loginRequestSchema),
    defaultValues: { email: '', password: '' },
  });

  const mfaForm = useForm({
    resolver: zodResolver(loginMfaRequestSchema),
    defaultValues: { mfaToken: '' },
  });

  const onSubmitCredentials = async (values: LoginRequest): Promise<void> => {
    setFormError(null);
    try {
      const res = await apiRequest<LoginApiResponse>('/api/v1/auth/login', {
        method: 'POST',
        body: values,
      });

      if (res.mfaRequired) {
        setMfaToken(res.mfaToken);
        mfaForm.setValue('mfaToken', res.mfaToken);
        return;
      }

      await establishSession(res.accessToken);
      toast.info('Please complete TOTP MFA enrollment to unlock your vault.');
      void navigate('/mfa-setup', { replace: true });
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        applyProblemErrors(err.toProblemDetails(), credentialsForm.setError);
        setFormError(err.detail);
      } else {
        setFormError('Unable to sign in right now. Please try again.');
      }
    }
  };

  const onSubmitMfa = async (values: LoginMfaRequest): Promise<void> => {
    setFormError(null);
    try {
      const res = await apiRequest<{ readonly accessToken: string }>('/api/v1/auth/login/mfa', {
        method: 'POST',
        body: values,
      });
      await establishSession(res.accessToken);
      toast.success('Signed in securely');
      void navigate(fromPath, { replace: true });
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        applyProblemErrors(err.toProblemDetails(), mfaForm.setError);
        setFormError(err.detail);
      } else {
        setFormError('MFA verification failed. Please retry.');
      }
    }
  };

  return (
    <Card className="w-full shadow-md">
      <CardHeader>
        <div className="mb-2 inline-flex h-10 w-10 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
          {mfaToken ? <ShieldCheck className="h-5 w-5" /> : <LockKeyhole className="h-5 w-5" />}
        </div>
        <CardTitle>{mfaToken ? 'Two-Factor Verification' : 'Sign in to Digital Legacy'}</CardTitle>
        <CardDescription>
          {mfaToken
            ? 'Enter the 6-digit code from your authenticator app.'
            : 'Access tokens stay strictly in memory with httpOnly cookie rotation.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {formError ? <AlertBanner tone="danger">{formError}</AlertBanner> : null}

        {!mfaToken ? (
          <form
            onSubmit={(e) => void credentialsForm.handleSubmit(onSubmitCredentials)(e)}
            className="space-y-4"
            noValidate
          >
            <div className="space-y-1.5">
              <Label htmlFor="login-email">Email Address</Label>
              <Input
                id="login-email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                {...credentialsForm.register('email')}
              />
              {credentialsForm.formState.errors.email ? (
                <p className="text-xs text-red-600">
                  {credentialsForm.formState.errors.email.message}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="login-password">Password</Label>
              <Input
                id="login-password"
                type="password"
                autoComplete="current-password"
                {...credentialsForm.register('password')}
              />
              {credentialsForm.formState.errors.password ? (
                <p className="text-xs text-red-600">
                  {credentialsForm.formState.errors.password.message}
                </p>
              ) : null}
            </div>

            <Button
              type="submit"
              className="w-full"
              disabled={credentialsForm.formState.isSubmitting}
            >
              {credentialsForm.formState.isSubmitting ? 'Signing in...' : 'Continue'}
            </Button>

            <div className="flex items-center justify-between text-xs text-slate-600">
              <Link to="/register" className="text-blue-600 hover:underline">
                Create account
              </Link>
              <Link to="/forgot-password" className="text-blue-600 hover:underline">
                Forgot password?
              </Link>
            </div>
          </form>
        ) : (
          <form
            onSubmit={(e) => void mfaForm.handleSubmit(onSubmitMfa)(e)}
            className="space-y-4"
            noValidate
          >
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="login-mfa-input">
                  {useRecovery ? 'Single-Use Recovery Code' : 'Authenticator Code'}
                </Label>
                <button
                  type="button"
                  onClick={() => {
                    setUseRecovery((prev) => !prev);
                    mfaForm.setValue('code', undefined);
                    mfaForm.setValue('recoveryCode', undefined);
                    setFormError(null);
                  }}
                  className="text-xs font-medium text-blue-600 hover:underline"
                >
                  {useRecovery ? 'Use authenticator code' : 'Use recovery code'}
                </button>
              </div>
              {useRecovery ? (
                <Input
                  id="login-mfa-input"
                  autoComplete="one-time-code"
                  placeholder="ABCD-EFGH"
                  {...mfaForm.register('recoveryCode')}
                />
              ) : (
                <Input
                  id="login-mfa-input"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="123456"
                  {...mfaForm.register('code')}
                />
              )}
              {mfaForm.formState.errors.code || mfaForm.formState.errors.recoveryCode ? (
                <p className="text-xs text-red-600">
                  {mfaForm.formState.errors.code?.message ??
                    mfaForm.formState.errors.recoveryCode?.message}
                </p>
              ) : null}
            </div>

            <Button type="submit" className="w-full" disabled={mfaForm.formState.isSubmitting}>
              {mfaForm.formState.isSubmitting ? 'Verifying...' : 'Verify & Sign In'}
            </Button>

            <Button
              variant="ghost"
              className="w-full"
              onClick={() => {
                setMfaToken(null);
                setFormError(null);
              }}
            >
              Use a different account
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
