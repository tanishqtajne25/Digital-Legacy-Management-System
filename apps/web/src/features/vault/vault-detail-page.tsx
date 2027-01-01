import { zodResolver } from '@hookform/resolvers/zod';
import {
  type AssetSecretPayload,
  type CreateGrantRequest,
  createGrantRequestSchema,
  triggerEventSchema,
} from '@legacy/shared';
import {
  ArrowLeft,
  Download,
  FileText,
  Lock,
  Plus,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { type ChangeEvent, type FormEvent, type ReactElement, useCallback, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ApiError } from '../../api/client.js';
import { SecretMaskViewer } from '../../components/shared/secret-viewer.js';
import { TriggerBadge } from '../../components/shared/status-badge.js';
import { Button } from '../../components/ui/button.js';
import { ConfirmDialog } from '../../components/ui/dialog.js';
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
  Spinner,
} from '../../components/ui/primitives.js';
import { useContacts } from '../contacts/index.js';
import {
  useAssetDetail,
  useAssetGrants,
  useCreateGrant,
  useDeleteAsset,
  useDeleteAssetFile,
  useDeleteGrant,
  useDownloadAssetFile,
  useRevealAsset,
  useUpdateAsset,
  useUploadAssetFile,
} from './hooks.js';

export function VaultDetailPage(): ReactElement {
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const detailQuery = useAssetDetail(id);
  const grantsQuery = useAssetGrants(id);
  const contactsQuery = useContacts();

  const updateAsset = useUpdateAsset(id);
  const deleteAsset = useDeleteAsset(id);
  const revealAsset = useRevealAsset(id);
  const uploadFile = useUploadAssetFile(id);
  const downloadFile = useDownloadAssetFile(id);
  const deleteFile = useDeleteAssetFile(id);
  const createGrant = useCreateGrant(id);
  const deleteGrant = useDeleteGrant(id);

  const [revealedSecret, setRevealedSecret] = useState<AssetSecretPayload | null>(null);
  const [editName, setEditName] = useState('');
  const [confirmDeleteAsset, setConfirmDeleteAsset] = useState(false);
  const [grantToDelete, setGrantToDelete] = useState<string | null>(null);

  const clearSecret = useCallback(() => setRevealedSecret(null), []);

  const grantForm = useForm({
    resolver: zodResolver(createGrantRequestSchema),
    defaultValues: { contactId: '', trigger: 'DEATH' as const, delayDays: 0, accessDays: null },
  });
  const selectedTrigger = grantForm.watch('trigger');

  const handleReveal = async (): Promise<void> => {
    try {
      const res = await revealAsset.mutateAsync();
      setRevealedSecret(res.secret);
    } catch (err: unknown) {
      toast.error(err instanceof ApiError ? err.detail : 'Failed to decrypt asset.');
    }
  };

  const handleRename = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    if (!editName.trim()) return;
    try {
      await updateAsset.mutateAsync({ name: editName.trim() });
      setEditName('');
      toast.success('Asset label updated.');
    } catch (err: unknown) {
      toast.error(err instanceof ApiError ? err.detail : 'Update failed.');
    }
  };

  const handleUploadChange = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      await uploadFile.mutateAsync(file);
      toast.success(`Encrypted attachment "${file.name}" uploaded.`);
    } catch (err: unknown) {
      toast.error(err instanceof ApiError ? err.detail : 'File upload failed.');
    }
  };

  const handleCreateGrant = async (values: CreateGrantRequest): Promise<void> => {
    try {
      await createGrant.mutateAsync(values);
      grantForm.reset({ contactId: '', trigger: 'DEATH', delayDays: 0, accessDays: null });
      toast.success('Release rule saved.');
    } catch (err: unknown) {
      toast.error(err instanceof ApiError ? err.detail : 'Could not save release grant.');
    }
  };

  if (detailQuery.isLoading) {
    return (
      <div className="flex justify-center py-12">
        <Spinner label="Loading asset record..." />
      </div>
    );
  }

  if (detailQuery.isError || !detailQuery.data) {
    return (
      <div className="space-y-4">
        <Button asChild variant="outline" size="sm">
          <Link to="/vault">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to Vault
          </Link>
        </Button>
        <AlertBanner tone="danger">
          {detailQuery.error instanceof Error ? detailQuery.error.message : 'Asset not found.'}
        </AlertBanner>
      </div>
    );
  }

  const asset = detailQuery.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button asChild variant="outline" size="sm">
            <Link to="/vault">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Vault
            </Link>
          </Button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">{asset.name}</h1>
            <p className="text-xs text-slate-600">{asset.categoryName}</p>
          </div>
        </div>
        <Button
          type="button"
          variant="destructive"
          size="sm"
          onClick={() => setConfirmDeleteAsset(true)}
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          Delete Asset
        </Button>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <Lock className="h-4 w-4 text-blue-600" aria-hidden="true" />
                Encrypted Secret Payload
              </CardTitle>
              <Button
                type="button"
                size="sm"
                onClick={() => void handleReveal()}
                disabled={revealAsset.isPending}
              >
                {revealAsset.isPending ? 'Decrypting...' : 'Reveal Secret (MFA)'}
              </Button>
            </div>
            <CardDescription>
              Step-up TOTP is required. Revealed values auto-hide after 30 seconds and are never
              cached.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <SecretMaskViewer secret={revealedSecret} onClear={clearSecret} />

            <form onSubmit={(e) => void handleRename(e)} className="flex gap-2 pt-2">
              <Input
                aria-label="Rename asset label"
                placeholder="Update non-sensitive label..."
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
              />
              <Button type="submit" variant="outline" size="sm" disabled={updateAsset.isPending}>
                Rename
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <FileText className="h-4 w-4 text-blue-600" aria-hidden="true" />
                Encrypted Attachments ({String(asset.files.length)})
              </CardTitle>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{uploadFile.isPending ? 'Uploading...' : 'Upload File'}</span>
                <input
                  type="file"
                  className="sr-only"
                  onChange={(e) => void handleUploadChange(e)}
                  disabled={uploadFile.isPending}
                />
              </label>
            </div>
            <CardDescription>
              Files are magic-byte checked, scanned, and encrypted per file with a unique DEK.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {asset.files.length === 0 ? (
              <p className="text-xs text-slate-600">No attachments encrypted under this asset.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {asset.files.map((file) => (
                  <li
                    key={file.id}
                    className="flex items-center justify-between gap-2 py-2.5 text-sm"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-slate-900">{file.originalName}</p>
                      <p className="text-xs text-slate-600">
                        {file.mimeType} · {file.sizeBytes} bytes
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          void downloadFile
                            .mutateAsync({ fileId: file.id, originalName: file.originalName })
                            .catch((err: unknown) =>
                              toast.error(err instanceof ApiError ? err.detail : 'Download failed'),
                            )
                        }
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        Download
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Delete ${file.originalName}`}
                        onClick={() =>
                          void deleteFile
                            .mutateAsync(file.id)
                            .then(() => toast.success(`Deleted ${file.originalName}`))
                            .catch((err: unknown) =>
                              toast.error(
                                err instanceof ApiError ? err.detail : 'Failed to delete file.',
                              ),
                            )
                        }
                      >
                        <Trash2 className="h-4 w-4 text-red-500" aria-hidden="true" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="h-4 w-4 text-blue-600" aria-hidden="true" />
            Release Policies for This Asset
          </CardTitle>
          <CardDescription>
            Specify who unlocks this asset, under what trigger (death or temporary incapacity), and
            how long access remains active.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {(grantsQuery.data ?? []).length === 0 ? (
            <p className="text-xs text-slate-600">No release rules attached yet.</p>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {(grantsQuery.data ?? []).map((grant) => (
                <div
                  key={grant.id}
                  className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 p-3.5"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">
                        {grant.contactName}
                      </span>
                      <TriggerBadge trigger={grant.trigger} />
                    </div>
                    <p className="text-xs text-slate-600">{grant.contactEmail}</p>
                    <p className="text-xs text-slate-700">
                      Available +{String(grant.delayDays)}d after waiting period
                      {grant.accessDays
                        ? ` · expires automatically after ${String(grant.accessDays)} days`
                        : ' · permanent release'}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Delete grant rule"
                    onClick={() => setGrantToDelete(grant.id)}
                  >
                    <Trash2 className="h-4 w-4 text-red-500" aria-hidden="true" />
                  </Button>
                </div>
              ))}
            </div>
          )}

          <form
            onSubmit={(e) => void grantForm.handleSubmit(handleCreateGrant)(e)}
            className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 md:grid-cols-5"
            noValidate
          >
            <div className="space-y-1 md:col-span-2">
              <Label htmlFor="grant-contact">Contact</Label>
              <Select id="grant-contact" {...grantForm.register('contactId')}>
                <option value="">Select designated contact...</option>
                {(contactsQuery.data?.items ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.fullName} ({c.email})
                  </option>
                ))}
              </Select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="grant-trigger">Trigger</Label>
              <Select id="grant-trigger" {...grantForm.register('trigger')}>
                {triggerEventSchema.options.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </Select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="grant-delay">Delay Days</Label>
              <Input
                id="grant-delay"
                type="number"
                min={0}
                max={3650}
                {...grantForm.register('delayDays', { valueAsNumber: true })}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="grant-access">
                {selectedTrigger === 'INCAPACITY' ? 'Access Days (Req.)' : 'Access Days (Opt.)'}
              </Label>
              <Input
                id="grant-access"
                type="number"
                min={1}
                max={3650}
                placeholder={selectedTrigger === 'INCAPACITY' ? 'e.g. 180' : 'Permanent'}
                {...grantForm.register('accessDays', {
                  setValueAs: (v: unknown) =>
                    v === '' || v === null || v === undefined ? null : Number(v),
                })}
              />
            </div>

            <div className="flex items-end justify-between md:col-span-5">
              <p className="text-xs text-red-600">
                {grantForm.formState.errors.contactId?.message ??
                  grantForm.formState.errors.delayDays?.message ??
                  grantForm.formState.errors.accessDays?.message}
              </p>
              <Button type="submit" size="sm" disabled={createGrant.isPending}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add Release Rule
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={confirmDeleteAsset}
        onOpenChange={setConfirmDeleteAsset}
        title="Delete Encrypted Asset?"
        description="This removes the encrypted record and its attachments permanently (blocked if active releases exist)."
        confirmLabel="Delete Asset"
        destructive
        isPending={deleteAsset.isPending}
        onConfirm={async () => {
          try {
            await deleteAsset.mutateAsync();
            toast.success('Asset removed from vault.');
            void navigate('/vault', { replace: true });
          } catch (err: unknown) {
            toast.error(err instanceof ApiError ? err.detail : 'Failed to delete asset.');
            setConfirmDeleteAsset(false);
          }
        }}
      />

      <ConfirmDialog
        open={grantToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setGrantToDelete(null);
        }}
        title="Delete Release Rule?"
        description="Deleting a release rule requires step-up verification and removes access for future claims."
        confirmLabel="Delete Rule"
        destructive
        isPending={deleteGrant.isPending}
        onConfirm={async () => {
          if (!grantToDelete) return;
          try {
            await deleteGrant.mutateAsync(grantToDelete);
            toast.success('Release grant deleted.');
          } catch (err: unknown) {
            toast.error(err instanceof ApiError ? err.detail : 'Could not delete release grant.');
          } finally {
            setGrantToDelete(null);
          }
        }}
      />
    </div>
  );
}
