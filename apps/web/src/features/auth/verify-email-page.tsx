import { zodResolver } from '@hookform/resolvers/zod';
import { type VerifyEmailRequest, verifyEmailRequestSchema } from '@legacy/shared';
import { MailCheck } from 'lucide-react';
import { type ReactElement, useEffect, useState } from 'react';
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

export function VerifyEmailPage(): ReactElement {
  const [searchParams] = useSearchParams();
  const initialToken = searchParams.get('token') ?? '';

  const [formError, setFormError] = useState<string | null>(null);
  const [verifiedMessage, setVerifiedMessage] = useState<string | null>(null);

  const form = useForm({
    resolver: zodResolver(verifyEmailRequestSchema),
    defaultValues: { token: initialToken },
  });

  const submitToken = async (values: VerifyEmailRequest): Promise<void> => {
    setFormError(null);
    try {
      const res = await apiRequest<{ readonly message: string }>('/api/v1/auth/verify-email', {
        method: 'POST',
        body: values,
      });
      setVerifiedMessage(res.message);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        applyProblemErrors(err.toProblemDetails(), form.setError);
        setFormError(err.detail);
      } else {
        setFormError('Verification failed. The token may be invalid or expired.');
      }
    }
  };

  useEffect(() => {
    if (initialToken.length >= 16) {
      void submitToken({ token: initialToken });
    }
  }, []);

  return (
    <Card className="w-full shadow-md">
      <CardHeader>
        <div className="mb-1 flex items-center gap-2 text-blue-600">
          <MailCheck className="h-5 w-5" aria-hidden="true" />
          <span className="text-xs font-semibold uppercase tracking-wider">Email Verification</span>
        </div>
        <CardTitle className="text-xl">Verify your email address</CardTitle>
        <CardDescription>
          Confirm your account ownership before signing in or claiming designations.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {formError ? <AlertBanner tone="danger">{formError}</AlertBanner> : null}

        {verifiedMessage ? (
          <div className="space-y-4">
            <AlertBanner tone="success" title="Email Verified">
              {verifiedMessage}
            </AlertBanner>
            <Button asChild className="w-full">
              <Link to="/login">Proceed to Sign In</Link>
            </Button>
          </div>
        ) : (
          <form
            onSubmit={(e) => void form.handleSubmit(submitToken)(e)}
            className="space-y-4"
            noValidate
          >
            <div className="space-y-1.5">
              <Label htmlFor="verify-token">Verification Token</Label>
              <Input
                id="verify-token"
                autoComplete="one-time-code"
                placeholder="Paste your one-time token"
                {...form.register('token')}
              />
              {form.formState.errors.token ? (
                <p className="text-xs text-red-600">{form.formState.errors.token.message}</p>
              ) : null}
            </div>

            <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting ? 'Verifying...' : 'Verify Email'}
            </Button>

            <p className="text-center text-xs text-slate-600">
              <Link to="/login" className="text-blue-600 hover:underline">
                Return to Sign In
              </Link>
            </p>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
