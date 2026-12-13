import { zodResolver } from '@hookform/resolvers/zod';
import { type MfaEnableRequest, mfaEnableRequestSchema } from '@legacy/shared';
import { Copy, ShieldCheck } from 'lucide-react';
import { type ReactElement, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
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
  Spinner,
} from '../../components/ui/primitives.js';
import { applyProblemErrors, copyWithAutoClear } from '../../lib/utils.js';

interface MfaSetupPayload {
  readonly otpauthUri: string;
  readonly qrDataUrl: string;
}

interface MfaEnablePayload {
  readonly accessToken: string;
  readonly recoveryCodes: readonly string[];
}

export function MfaSetupPage(): ReactElement {
  const { establishSession } = useAuth();
  const navigate = useNavigate();

  const [setupData, setSetupData] = useState<MfaSetupPayload | null>(null);
  const [loadingSetup, setLoadingSetup] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<readonly string[] | null>(null);
  const [enabledAccessToken, setEnabledAccessToken] = useState<string | null>(null);
  const [confirmedSaved, setConfirmedSaved] = useState(false);

  const form = useForm({
    resolver: zodResolver(mfaEnableRequestSchema),
    defaultValues: { code: '' },
  });

  useEffect(() => {
    let active = true;
    const loadSetup = async (): Promise<void> => {
      try {
        const res = await apiRequest<MfaSetupPayload>('/api/v1/me/mfa/setup', {
          method: 'POST',
          body: {},
        });
        if (active) setSetupData(res);
      } catch (err: unknown) {
        if (active) {
          setFormError(
            err instanceof ApiError ? err.detail : 'Unable to start authenticator enrollment.',
          );
        }
      } finally {
        if (active) setLoadingSetup(false);
      }
    };
    void loadSetup();
    return () => {
      active = false;
    };
  }, []);

  const onEnable = async (values: MfaEnableRequest): Promise<void> => {
    setFormError(null);
    try {
      const res = await apiRequest<MfaEnablePayload>('/api/v1/me/mfa/enable', {
        method: 'POST',
        body: values,
      });
      setEnabledAccessToken(res.accessToken);
      setRecoveryCodes(res.recoveryCodes);
      toast.success('Two-factor authentication enabled and vault key provisioned.');
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        applyProblemErrors(err.toProblemDetails(), form.setError);
        setFormError(err.detail);
      } else {
        setFormError('Could not confirm TOTP code. Please try again.');
      }
    }
  };

  if (recoveryCodes) {
    return (
      <Card className="w-full shadow-md">
        <CardHeader>
          <CardTitle className="text-xl text-emerald-800">Save Your 10 Recovery Codes</CardTitle>
          <CardDescription>
            Each code can be used once if you lose your authenticator app. They are shown only once.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-900">
            {recoveryCodes.map((code) => (
              <div key={code} className="rounded bg-white px-2.5 py-1.5 text-center shadow-xs">
                {code}
              </div>
            ))}
          </div>

          <Button
            type="button"
            variant="outline"
            className="w-full"
            onClick={() => {
              void copyWithAutoClear(recoveryCodes.join('\n'), 30_000);
              toast.success('Recovery codes copied (auto-clears clipboard in 30s)');
            }}
          >
            <Copy className="h-4 w-4" aria-hidden="true" />
            Copy Recovery Codes
          </Button>

          <label className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
            <input
              type="checkbox"
              checked={confirmedSaved}
              onChange={(e) => setConfirmedSaved(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-blue-600"
            />
            <span>I have securely saved these recovery codes in an offline location.</span>
          </label>

          <Button
            type="button"
            className="w-full"
            disabled={!confirmedSaved}
            onClick={() => {
              void (async () => {
                if (enabledAccessToken) {
                  await establishSession(enabledAccessToken);
                }
                void navigate('/dashboard', { replace: true });
              })();
            }}
          >
            Continue to Dashboard
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="w-full shadow-md">
      <CardHeader>
        <div className="mb-1 flex items-center gap-2 text-blue-600">
          <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          <span className="text-xs font-semibold uppercase tracking-wider">Mandatory MFA</span>
        </div>
        <CardTitle className="text-xl">Enroll Two-Factor Authentication</CardTitle>
        <CardDescription>
          Scan the QR code with an authenticator app to initialize your personal vault key.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {formError ? <AlertBanner tone="danger">{formError}</AlertBanner> : null}

        {loadingSetup ? (
          <div className="flex justify-center py-8">
            <Spinner label="Generating TOTP secret..." />
          </div>
        ) : setupData ? (
          <div className="space-y-4">
            <div className="flex flex-col items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <img
                src={setupData.qrDataUrl}
                alt="Authenticator TOTP QR Code"
                className="h-44 w-44 rounded-lg bg-white p-2 shadow-xs"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  void copyWithAutoClear(setupData.otpauthUri, 30_000);
                  toast.success('Setup URI copied');
                }}
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                Copy Manual URI
              </Button>
              <details className="w-full text-center text-xs text-slate-600">
                <summary className="cursor-pointer font-medium text-slate-600 hover:text-slate-900">
                  Unable to scan? View manual setup URI
                </summary>
                <code
                  data-testid="mfa-manual-uri"
                  className="mt-2 block break-all rounded border border-slate-200 bg-white p-2 font-mono text-[11px] text-slate-700"
                >
                  {setupData.otpauthUri}
                </code>
              </details>
            </div>

            <form
              onSubmit={(e) => void form.handleSubmit(onEnable)(e)}
              className="space-y-4"
              noValidate
            >
              <div className="space-y-1.5">
                <Label htmlFor="mfa-setup-code">6-Digit Verification Code</Label>
                <Input
                  id="mfa-setup-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="123456"
                  {...form.register('code')}
                />
                {form.formState.errors.code ? (
                  <p className="text-xs text-red-600">{form.formState.errors.code.message}</p>
                ) : null}
              </div>

              <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
                {form.formState.isSubmitting ? 'Activating...' : 'Confirm & Provision Vault'}
              </Button>
            </form>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
