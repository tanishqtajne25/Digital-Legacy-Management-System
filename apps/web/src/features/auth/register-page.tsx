import { zodResolver } from '@hookform/resolvers/zod';
import { type RegisterRequest, registerRequestSchema } from '@legacy/shared';
import { UserPlus } from 'lucide-react';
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

export function RegisterPage(): ReactElement {
  const [formError, setFormError] = useState<string | null>(null);
  const [submittedMessage, setSubmittedMessage] = useState<string | null>(null);

  const form = useForm({
    resolver: zodResolver(registerRequestSchema),
    defaultValues: { fullName: '', email: '', password: '' },
  });

  const onSubmit = async (values: RegisterRequest): Promise<void> => {
    setFormError(null);
    const payload: RegisterRequest = {
      email: values.email,
      fullName: values.fullName,
      password: values.password,
      ...(values.phone && values.phone.length > 0 ? { phone: values.phone } : {}),
    };
    try {
      const res = await apiRequest<{ readonly message: string }>('/api/v1/auth/register', {
        method: 'POST',
        body: payload,
      });
      setSubmittedMessage(res.message);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        applyProblemErrors(err.toProblemDetails(), form.setError);
        setFormError(err.detail);
      } else {
        setFormError('Registration could not be completed right now.');
      }
    }
  };

  return (
    <Card className="w-full shadow-md">
      <CardHeader>
        <div className="mb-1 flex items-center gap-2 text-blue-600">
          <UserPlus className="h-5 w-5" aria-hidden="true" />
          <span className="text-xs font-semibold uppercase tracking-wider">Create Account</span>
        </div>
        <CardTitle className="text-xl">Join Digital Legacy</CardTitle>
        <CardDescription>
          Store encrypted digital assets and define verified release rules for your family.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {formError ? <AlertBanner tone="danger">{formError}</AlertBanner> : null}

        {submittedMessage ? (
          <div className="space-y-4">
            <AlertBanner tone="success" title="Check your email">
              {submittedMessage}
            </AlertBanner>
            <div className="flex items-center justify-between text-xs">
              <Link to="/verify-email" className="font-medium text-blue-600 hover:underline">
                Have a verification token?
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
              <Label htmlFor="reg-fullname">Full Name</Label>
              <Input
                id="reg-fullname"
                autoComplete="name"
                placeholder="Tanishq Tajne"
                {...form.register('fullName')}
              />
              {form.formState.errors.fullName ? (
                <p className="text-xs text-red-600">{form.formState.errors.fullName.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="reg-email">Email Address</Label>
              <Input
                id="reg-email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                {...form.register('email')}
              />
              {form.formState.errors.email ? (
                <p className="text-xs text-red-600">{form.formState.errors.email.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="reg-phone">Phone (optional)</Label>
              <Input
                id="reg-phone"
                type="tel"
                autoComplete="tel"
                placeholder="+91 90000 00000"
                {...form.register('phone', {
                  setValueAs: (v: string) => (v.trim() === '' ? undefined : v),
                })}
              />
              {form.formState.errors.phone ? (
                <p className="text-xs text-red-600">{form.formState.errors.phone.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="reg-password">Password</Label>
              <Input
                id="reg-password"
                type="password"
                autoComplete="new-password"
                {...form.register('password')}
              />
              <p className="text-xs text-slate-600">
                Use a strong passphrase (at least 12 characters; paste from a password manager is
                supported).
              </p>
              {form.formState.errors.password ? (
                <p className="text-xs text-red-600">{form.formState.errors.password.message}</p>
              ) : null}
            </div>

            <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting ? 'Creating account...' : 'Create Account'}
            </Button>

            <p className="text-center text-xs text-slate-600">
              Already have an account?{' '}
              <Link to="/login" className="font-medium text-blue-600 hover:underline">
                Sign in
              </Link>
            </p>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
