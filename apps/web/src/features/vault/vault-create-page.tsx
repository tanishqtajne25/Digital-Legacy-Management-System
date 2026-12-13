import { type CreateAssetRequest, createAssetRequestSchema } from '@legacy/shared';
import { ArrowLeft, Plus, Trash2 } from 'lucide-react';
import { type FormEvent, type ReactElement, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ApiError } from '../../api/client.js';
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
  Select,
  Textarea,
} from '../../components/ui/primitives.js';
import { useAssetCategories, useCreateAsset } from './hooks.js';

interface SecretPair {
  readonly id: number;
  readonly key: string;
  readonly value: string;
}

export function VaultCreatePage(): ReactElement {
  const navigate = useNavigate();
  const categoriesQuery = useAssetCategories();
  const createAsset = useCreateAsset();

  const [categoryId, setCategoryId] = useState<string>('');
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'fields' | 'note'>('fields');
  const [note, setNote] = useState('');
  const [pairs, setPairs] = useState<readonly SecretPair[]>([
    { id: 1, key: 'accountIdentifier', value: '' },
    { id: 2, key: 'accessInstructions', value: '' },
  ]);
  const [formError, setFormError] = useState<string | null>(null);

  const selectedCategory =
    categoryId || (categoriesQuery.data?.[0] ? String(categoriesQuery.data[0].id) : '');

  const buildSecretPayload = (): CreateAssetRequest['secret'] | null => {
    if (mode === 'note') {
      const trimmed = note.trim();
      return trimmed.length > 0 ? trimmed : null;
    }
    const entries = pairs
      .map((pair) => [pair.key.trim(), pair.value] as const)
      .filter(([key]) => key.length > 0);
    return entries.length > 0 ? Object.fromEntries(entries) : null;
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    setFormError(null);

    const secretPayload = buildSecretPayload();
    if (!secretPayload) {
      setFormError('Provide at least one encrypted field or recovery note.');
      return;
    }

    const parsed = createAssetRequestSchema.safeParse({
      categoryId: Number(selectedCategory),
      name,
      secret: secretPayload,
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Please check the asset fields.');
      return;
    }

    try {
      const created = await createAsset.mutateAsync(parsed.data);
      toast.success('Digital asset encrypted and stored safely.');
      void navigate(`/vault/${created.id}`, { replace: true });
    } catch (err: unknown) {
      setFormError(err instanceof ApiError ? err.detail : 'Failed to create asset.');
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex items-center gap-3">
        <Button asChild variant="outline" size="sm">
          <Link to="/vault">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to Vault
          </Link>
        </Button>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Add Digital Asset</h1>
      </div>

      <AlertBanner tone="warning" title="Keep Secrets Out of Asset Names">
        Asset names are stored unencrypted as navigation labels. Enter account numbers, passwords,
        or PINs exclusively in the encrypted payload section below.
      </AlertBanner>

      <Card>
        <CardHeader>
          <CardTitle>Encrypted Record Details</CardTitle>
          <CardDescription>
            Payloads are envelope-encrypted server-side with AES-256-GCM before storage.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            {formError ? <AlertBanner tone="danger">{formError}</AlertBanner> : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="asset-category">Category</Label>
                <Select
                  id="asset-category"
                  value={selectedCategory}
                  onChange={(e) => setCategoryId(e.target.value)}
                >
                  {(categoriesQuery.data ?? []).map((cat) => (
                    <option key={cat.id} value={String(cat.id)}>
                      {cat.name}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="asset-name">Asset Label (Non-Sensitive)</Label>
                <Input
                  id="asset-name"
                  placeholder="Primary Checking Account"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Encrypted Secret Payload</Label>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={mode === 'fields' ? 'default' : 'outline'}
                    onClick={() => setMode('fields')}
                  >
                    Structured Fields
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={mode === 'note' ? 'default' : 'outline'}
                    onClick={() => setMode('note')}
                  >
                    Secure Note
                  </Button>
                </div>
              </div>

              {mode === 'note' ? (
                <Textarea
                  aria-label="Encrypted secure note"
                  placeholder="Instructions, locker code, or recovery instructions..."
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  rows={5}
                />
              ) : (
                <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                  {pairs.map((pair, idx) => (
                    <div key={pair.id} className="grid grid-cols-12 gap-2">
                      <Input
                        className="col-span-5"
                        aria-label={`Field key ${String(idx + 1)}`}
                        placeholder="Key (e.g. customerId)"
                        value={pair.key}
                        onChange={(e) =>
                          setPairs((prev) =>
                            prev.map((p) => (p.id === pair.id ? { ...p, key: e.target.value } : p)),
                          )
                        }
                      />
                      <Input
                        className="col-span-6"
                        aria-label={`Field value ${String(idx + 1)}`}
                        type="password"
                        autoComplete="off"
                        placeholder="Sensitive value"
                        value={pair.value}
                        onChange={(e) =>
                          setPairs((prev) =>
                            prev.map((p) =>
                              p.id === pair.id ? { ...p, value: e.target.value } : p,
                            ),
                          )
                        }
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label="Remove field"
                        disabled={pairs.length <= 1}
                        onClick={() => setPairs((prev) => prev.filter((p) => p.id !== pair.id))}
                      >
                        <Trash2 className="h-4 w-4 text-slate-400" aria-hidden="true" />
                      </Button>
                    </div>
                  ))}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setPairs((prev) => [...prev, { id: Date.now(), key: '', value: '' }])
                    }
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Add Field
                  </Button>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => void navigate('/vault')}>
                Cancel
              </Button>
              <Button type="submit" disabled={createAsset.isPending || !selectedCategory}>
                {createAsset.isPending ? 'Encrypting...' : 'Encrypt & Save Asset'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
