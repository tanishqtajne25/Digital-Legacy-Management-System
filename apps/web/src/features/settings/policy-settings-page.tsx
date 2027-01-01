import { Clock, ShieldAlert } from 'lucide-react';
import { type FormEvent, type ReactElement, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ApiError } from '../../api/client.js';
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
import { useUpdateProfile } from './hooks.js';

export function PolicySettingsPage(): ReactElement {
  const { user } = useAuth();
  const updatePolicy = useUpdateProfile(true);
  const [days, setDays] = useState<number>(user?.waitingPeriodDays ?? 7);

  useEffect(() => {
    if (user?.waitingPeriodDays !== undefined) {
      setDays(user.waitingPeriodDays);
    }
  }, [user?.waitingPeriodDays]);

  const handleSave = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    if (!Number.isInteger(days) || days < 3 || days > 30) {
      toast.error('Waiting period must be a whole number between 3 and 30 days.');
      return;
    }
    try {
      await updatePolicy.mutateAsync({ waitingPeriodDays: days });
      toast.success(`Mandatory waiting period updated to ${String(days)} days.`);
    } catch (err: unknown) {
      toast.error(err instanceof ApiError ? err.detail : 'Could not update policy.');
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Waiting Period Policy</h1>
        <p className="text-sm text-slate-600">
          Control how long you are notified and able to contest an approved claim before any asset
          is released.
        </p>
      </div>

      <AlertBanner tone="info" title="Safety Net Against Fraudulent Claims">
        <span className="inline-flex items-center gap-1.5">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          If a verifier approves a claim against your vault, you immediately receive an email and
          can sign in to freeze or contest it throughout this window (3 to 30 days).
        </span>
      </AlertBanner>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Clock className="h-4 w-4 text-blue-600" aria-hidden="true" />
            Contest Window Duration (+StepUp Required)
          </CardTitle>
          <CardDescription>
            Currently set to <strong>{String(user?.waitingPeriodDays ?? 7)} days</strong>.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="waiting-days">Waiting Period (3–30 days)</Label>
              <div className="flex items-center gap-4">
                <input
                  id="waiting-days"
                  type="range"
                  min={3}
                  max={30}
                  value={days}
                  onChange={(e) => setDays(Number(e.target.value))}
                  className="h-2 w-full accent-blue-600"
                />
                <Input
                  aria-label="Waiting period days number"
                  type="number"
                  min={3}
                  max={30}
                  value={days}
                  onChange={(e) => setDays(Number(e.target.value))}
                  className="w-24 text-center"
                />
              </div>
            </div>

            <Button type="submit" disabled={updatePolicy.isPending}>
              {updatePolicy.isPending ? 'Saving...' : 'Save Waiting Period (+StepUp)'}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
