import type { AssetSecretPayload } from '@legacy/shared';
import { Copy, Eye, EyeOff } from 'lucide-react';
import { type ReactElement, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { copyWithAutoClear } from '../../lib/utils.js';
import { Button } from '../ui/button.js';

export const SECRET_AUTO_HIDE_MS = 30_000;

export function SecretMaskViewer({
  secret,
  onClear,
}: {
  readonly secret: AssetSecretPayload | null;
  readonly onClear: () => void;
}): ReactElement {
  const [secondsLeft, setSecondsLeft] = useState<number>(0);

  useEffect(() => {
    if (!secret) {
      setSecondsLeft(0);
      return;
    }

    setSecondsLeft(SECRET_AUTO_HIDE_MS / 1000);
    const hideTimer = setTimeout(() => {
      onClear();
    }, SECRET_AUTO_HIDE_MS);

    const interval = setInterval(() => {
      setSecondsLeft((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);

    return () => {
      clearTimeout(hideTimer);
      clearInterval(interval);
    };
  }, [secret, onClear]);

  if (!secret) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
        <div className="flex items-center gap-2 font-medium text-slate-800">
          <Eye className="h-4 w-4 text-slate-600" aria-hidden="true" />
          <span>Encrypted payload hidden</span>
        </div>
        <p className="mt-1 font-mono tracking-widest text-slate-600 select-none">
          ••••••••••••••••••••••••
        </p>
      </div>
    );
  }

  const formattedText = typeof secret === 'string' ? secret : JSON.stringify(secret, null, 2);

  const handleCopy = async (text: string): Promise<void> => {
    await copyWithAutoClear(text, SECRET_AUTO_HIDE_MS);
    toast.success('Copied to clipboard (auto-clears in 30s)');
  };

  return (
    <div
      className="space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/40 p-4"
      aria-live="polite"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-indigo-800">
          Decrypted secret visible — auto-hides in {String(secondsLeft)}s
        </span>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleCopy(formattedText)}
          >
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            Copy
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={onClear}>
            <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
            Hide Now
          </Button>
        </div>
      </div>

      {typeof secret === 'string' ? (
        <pre className="overflow-x-auto rounded-lg border border-slate-200 bg-white p-3 font-mono text-xs text-slate-800 whitespace-pre-wrap">
          {secret}
        </pre>
      ) : (
        <dl className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white text-sm">
          {Object.entries(secret).map(([key, value]) => (
            <div key={key} className="grid grid-cols-3 gap-2 px-3 py-2">
              <dt className="font-medium text-slate-600">{key}</dt>
              <dd className="col-span-2 font-mono text-xs break-all text-slate-900">
                {value === null ? 'null' : String(value)}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
