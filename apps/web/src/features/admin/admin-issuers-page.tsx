import { zodResolver } from '@hookform/resolvers/zod';
import {
  type CreateTrustedIssuerRequest,
  createTrustedIssuerSchema,
  issuerKeyAlgSchema,
} from '@legacy/shared';
import { KeySquare, Plus } from 'lucide-react';
import { type ReactElement, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { ApiError } from '../../api/client.js';
import { Button } from '../../components/ui/button.js';
import {
  AlertBanner,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
  Label,
  Select,
  Spinner,
  Textarea,
} from '../../components/ui/primitives.js';
import { useAdminIssuers, useCreateIssuer, useUpdateIssuer } from './hooks.js';

export function AdminIssuersPage(): ReactElement {
  const query = useAdminIssuers();
  const createIssuer = useCreateIssuer();
  const updateIssuer = useUpdateIssuer();
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm({
    resolver: zodResolver(createTrustedIssuerSchema),
    defaultValues: {
      name: '',
      keyAlg: 'ED25519' as const,
      publicKeyPem: '',
      isActive: true,
    },
  });

  const onCreate = async (values: CreateTrustedIssuerRequest): Promise<void> => {
    setFormError(null);
    try {
      await createIssuer.mutateAsync(values);
      form.reset({ name: '', keyAlg: 'ED25519', publicKeyPem: '', isActive: true });
      toast.success('Trusted issuer registered.');
    } catch (err: unknown) {
      setFormError(err instanceof ApiError ? err.detail : 'Failed to create trusted issuer.');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Trusted Issuer Registry
        </h1>
        <p className="text-sm text-slate-500">
          Public keys (Ed25519 / ECDSA P-256 SPKI PEM) used to verify QR/signature certificates.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Plus className="h-4 w-4 text-blue-600" aria-hidden="true" />
              Register Issuer (+StepUp)
            </CardTitle>
            <CardDescription>Keys are validated strictly before persistence.</CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={(e) => void form.handleSubmit(onCreate)(e)}
              className="space-y-4"
              noValidate
            >
              {formError ? <AlertBanner tone="danger">{formError}</AlertBanner> : null}

              <div className="space-y-1.5">
                <Label htmlFor="issuer-name">Issuer Name</Label>
                <Input
                  id="issuer-name"
                  placeholder="Pune Municipal Civil Registry"
                  {...form.register('name')}
                />
                {form.formState.errors.name ? (
                  <p className="text-xs text-red-600">{form.formState.errors.name.message}</p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="issuer-alg">Key Algorithm</Label>
                <Select id="issuer-alg" {...form.register('keyAlg')}>
                  {issuerKeyAlgSchema.options.map((alg) => (
                    <option key={alg} value={alg}>
                      {alg}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="issuer-pem">SPKI Public Key PEM</Label>
                <Textarea
                  id="issuer-pem"
                  rows={5}
                  className="font-mono text-xs"
                  placeholder="-----BEGIN PUBLIC KEY-----&#10;...&#10;-----END PUBLIC KEY-----"
                  {...form.register('publicKeyPem')}
                />
                {form.formState.errors.publicKeyPem ? (
                  <p className="text-xs text-red-600">
                    {form.formState.errors.publicKeyPem.message}
                  </p>
                ) : null}
              </div>

              <Button type="submit" className="w-full" disabled={createIssuer.isPending}>
                Register Issuer (+StepUp)
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <KeySquare className="h-4 w-4 text-blue-600" aria-hidden="true" />
              Registered Issuers ({String(query.data?.items.length ?? 0)})
            </CardTitle>
          </CardHeader>
          <CardContent>
            {query.isLoading ? (
              <Spinner label="Loading issuers..." />
            ) : query.isError ? (
              <AlertBanner tone="danger">{query.error.message}</AlertBanner>
            ) : (query.data?.items.length ?? 0) === 0 ? (
              <EmptyState
                title="No trusted issuers registered"
                description="Register simulated civil registry or hospital public keys to validate signed QR payloads."
              />
            ) : (
              <ul className="divide-y divide-slate-100">
                {(query.data?.items ?? []).map((issuer) => (
                  <li
                    key={issuer.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-900">{issuer.name}</span>
                        <Badge variant="indigo">{issuer.keyAlg}</Badge>
                        <Badge variant={issuer.isActive ? 'success' : 'neutral'}>
                          {issuer.isActive ? 'Active' : 'Inactive'}
                        </Badge>
                      </div>
                      <p className="mt-1 font-mono text-[11px] text-slate-400">
                        {issuer.publicKeyPem.split('\n').slice(1, 2).join('') || issuer.id}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={updateIssuer.isPending}
                      onClick={() =>
                        void updateIssuer
                          .mutateAsync({ id: issuer.id, body: { isActive: !issuer.isActive } })
                          .then(() => toast.success('Issuer updated.'))
                          .catch((err: unknown) =>
                            toast.error(err instanceof ApiError ? err.detail : 'Update failed.'),
                          )
                      }
                    >
                      {issuer.isActive ? 'Deactivate' : 'Activate'}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
