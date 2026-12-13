import { zodResolver } from '@hookform/resolvers/zod';
import { type ResetPasswordRequest, resetPasswordRequestSchema } from '@legacy/shared';
import { KeyRound } from 'lucide-react';
import { type ReactElement, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiError, apiRequest } from '../../api/client.js';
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

export function ResetPasswordPage(): ReactElement {
  const [searchParams] = useSearchParams();
  const initialToken = searchParams.get('token') ?? '';

  const [formError, setFormError] = useState<string | null>(null);
  const [doneMessage, setDoneMessage] = useState<string | null>(null);

  const form = useForm({
    resolver: zodResolver(resetPasswordRequestSchema),
    defaultValues: { token: initialToken, newPassword: '' },
  });

  const onSubmit = async (values: ResetPasswordRequest): Promise<void> => {
    setFormError(null);
    try {
      const res = await apiRequest<{ readonly message: string }>('/api/v1/auth/reset-password', {
        method: 'POST',
        body: values,
      });
      setDoneMessage(res.message);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        applyProblemErrors(err.toProblemDetails(), form.setError);
        setFormError(err.detail);
      } else {
        setFormError('Password reset failed. The token may have expired.');
      }
    }
  };

  return (
    <Card className="w-full shadow-md">
      <CardHeader>
        <div className="mb-1 flex items-center gap-2 text-blue-600">
          <KeyRound className="h-5 w-5" aria-hidden="true" />
          <span className="text-xs font-semibold uppercase tracking-wider">Set New Password</span>
        </div>
        <CardTitle className="text-xl">Reset password</CardTitle>
        <CardDescription>
          Completing a password reset revokes all active sessions for your security.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {formError ? <AlertBanner tone="danger">{formError}</AlertBanner> : null}

        {doneMessage ? (
          <div className="space-y-4">
            <AlertBanner tone="success" title="Password Updated">
              {doneMessage}
            </AlertBanner>
            <Button asChild className="w-full">
              <Link to="/login">Sign In with New Password</Link>
            </Button>
          </div>
        ) : (
          <form
            onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
            className="space-y-4"
            noValidate
          >
            <div className="space-y-1.5">
              <Label htmlFor="reset-token">Reset Token</Label>
              <Input id="reset-token" autoComplete="one-time-code" {...form.register('token')} />
              {form.formState.errors.token ? (
                <p className="text-xs text-red-600">{form.formState.errors.token.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="reset-password">New Password</Label>
              <Input
                id="reset-password"
                type="password"
                autoComplete="new-password"
                {...form.register('newPassword')}
              />
              {form.formState.errors.newPassword ? (
                <p className="text-xs text-red-600">{form.formState.errors.newPassword.message}</p>
              ) : null}
            </div>

            <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting ? 'Updating...' : 'Update Password'}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
