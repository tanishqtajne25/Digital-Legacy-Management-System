import { zodResolver } from '@hookform/resolvers/zod';
import { type ForgotPasswordRequest, forgotPasswordRequestSchema } from '@legacy/shared';
import { KeyRound } from 'lucide-react';
import { type ReactElement, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router-dom';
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

export function ForgotPasswordPage(): ReactElement {
  const [formError, setFormError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const form = useForm({
    resolver: zodResolver(forgotPasswordRequestSchema),
    defaultValues: { email: '' },
  });

  const onSubmit = async (values: ForgotPasswordRequest): Promise<void> => {
    setFormError(null);
    try {
      const res = await apiRequest<{ readonly message: string }>('/api/v1/auth/forgot-password', {
        method: 'POST',
        body: values,
      });
      setMessage(res.message);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        applyProblemErrors(err.toProblemDetails(), form.setError);
        setFormError(err.detail);
      } else {
        setFormError('Unable to process password reset request right now.');
      }
    }
  };

  return (
    <Card className="w-full shadow-md">
      <CardHeader>
        <div className="mb-1 flex items-center gap-2 text-blue-600">
          <KeyRound className="h-5 w-5" aria-hidden="true" />
          <span className="text-xs font-semibold uppercase tracking-wider">Recovery</span>
        </div>
        <CardTitle className="text-xl">Forgot your password?</CardTitle>
        <CardDescription>
          Enter your account email and we will send a 30-minute reset link if eligible.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {formError ? <AlertBanner tone="danger">{formError}</AlertBanner> : null}

        {message ? (
          <div className="space-y-4">
            <AlertBanner tone="info" title="Reset Requested">
              {message}
            </AlertBanner>
            <div className="flex items-center justify-between text-xs">
              <Link to="/reset-password" className="font-medium text-blue-600 hover:underline">
                Enter reset token
              </Link>
              <Link to="/login" className="font-medium text-slate-600 hover:underline">
                Back to Sign In
              </Link>
            </div>
          </div>
        ) : (
          <form
            onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
            className="space-y-4"
            noValidate
          >
            <div className="space-y-1.5">
              <Label htmlFor="forgot-email">Email Address</Label>
              <Input
                id="forgot-email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                {...form.register('email')}
              />
              {form.formState.errors.email ? (
                <p className="text-xs text-red-600">{form.formState.errors.email.message}</p>
              ) : null}
            </div>

            <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting ? 'Sending...' : 'Send Reset Link'}
            </Button>

            <p className="text-center text-xs text-slate-600">
              <Link to="/login" className="text-blue-600 hover:underline">
                Back to Sign In
              </Link>
            </p>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
