import { zodResolver } from '@hookform/resolvers/zod';
import {
  type CreateContactRequest,
  createContactRequestSchema,
  relationshipKindSchema,
} from '@legacy/shared';
import { Pencil, Plus, Trash2, UserCheck, Users } from 'lucide-react';
import { type ReactElement, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { ApiError } from '../../api/client.js';
import { Button } from '../../components/ui/button.js';
import { ConfirmDialog } from '../../components/ui/dialog.js';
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
} from '../../components/ui/primitives.js';
import { getInitials } from '../../lib/utils.js';
import {
  type ContactDto,
  useContacts,
  useCreateContact,
  useDeleteContact,
  useUpdateContact,
} from './hooks.js';

export function ContactsPage(): ReactElement {
  const contactsQuery = useContacts();
  const createContact = useCreateContact();
  const updateContact = useUpdateContact();
  const deleteContact = useDeleteContact();

  const [formError, setFormError] = useState<string | null>(null);
  const [editingContact, setEditingContact] = useState<ContactDto | null>(null);
  const editOpRef = useRef(0);
  const isSaving = createContact.isPending || updateContact.isPending;
  const [deleteTarget, setDeleteTarget] = useState<{
    readonly id: string;
    readonly fullName: string;
  } | null>(null);

  const form = useForm({
    resolver: zodResolver(createContactRequestSchema),
    defaultValues: { fullName: '', email: '', relationship: 'SPOUSE' as const },
  });

  const resetForm = (): void => {
    editOpRef.current += 1;
    setEditingContact(null);
    setFormError(null);
    form.reset({ fullName: '', email: '', relationship: 'SPOUSE' });
  };

  const onSave = async (values: CreateContactRequest): Promise<void> => {
    editOpRef.current += 1;
    const opId = editOpRef.current;
    setFormError(null);
    try {
      if (editingContact) {
        await updateContact.mutateAsync({ id: editingContact.id, body: values });
        toast.success('Designated contact updated.');
      } else {
        await createContact.mutateAsync(values);
        toast.success('Designated contact added and notified.');
      }
      if (opId === editOpRef.current) {
        resetForm();
      }
    } catch (err: unknown) {
      if (opId === editOpRef.current) {
        setFormError(err instanceof ApiError ? err.detail : 'Failed to save contact.');
      }
    }
  };

  const handleConfirmDelete = async (): Promise<void> => {
    if (!deleteTarget) return;
    try {
      await deleteContact.mutateAsync(deleteTarget.id);
      toast.success(`Removed ${deleteTarget.fullName}`);
      setDeleteTarget(null);
    } catch (err: unknown) {
      toast.error(err instanceof ApiError ? err.detail : 'Cannot remove contact right now.');
      setDeleteTarget(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Designated Contacts</h1>
        <p className="text-sm text-slate-600">
          People you designate as beneficiaries or guardians. Matched later by verified email.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              {editingContact ? (
                <Pencil className="h-4 w-4 text-blue-600" aria-hidden="true" />
              ) : (
                <Plus className="h-4 w-4 text-blue-600" aria-hidden="true" />
              )}
              {editingContact ? 'Edit Designated Contact' : 'Add Designated Contact'}
            </CardTitle>
            <CardDescription>
              {editingContact
                ? `Updating ${editingContact.fullName}.`
                : 'They will receive an email notice when designated (no asset secrets are shared).'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={(e) => void form.handleSubmit(onSave)(e)}
              className="space-y-4"
              noValidate
            >
              {formError ? <AlertBanner tone="danger">{formError}</AlertBanner> : null}

              <div className="space-y-1.5">
                <Label htmlFor="contact-name">Full Name</Label>
                <Input id="contact-name" placeholder="Ujwal Wagh" {...form.register('fullName')} />
                {form.formState.errors.fullName ? (
                  <p className="text-xs text-red-600">{form.formState.errors.fullName.message}</p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="contact-email">Verified Email</Label>
                <Input
                  id="contact-email"
                  type="email"
                  placeholder="contact@example.com"
                  {...form.register('email')}
                />
                {form.formState.errors.email ? (
                  <p className="text-xs text-red-600">{form.formState.errors.email.message}</p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="contact-rel">Relationship</Label>
                <Select id="contact-rel" {...form.register('relationship')}>
                  {relationshipKindSchema.options.map((rel) => (
                    <option key={rel} value={rel}>
                      {rel.replace('_', ' ')}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="flex gap-2">
                <Button type="submit" className="flex-1" disabled={isSaving}>
                  {isSaving ? 'Saving...' : editingContact ? 'Save Changes' : 'Add Contact'}
                </Button>
                {editingContact ? (
                  <Button type="button" variant="outline" disabled={isSaving} onClick={resetForm}>
                    Cancel
                  </Button>
                ) : null}
              </div>
            </form>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Users className="h-4 w-4 text-blue-600" aria-hidden="true" />
              Your Contacts ({String(contactsQuery.data?.items.length ?? 0)})
            </CardTitle>
            <CardDescription>
              Assign asset-specific death or incapacity release grants inside any asset page.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {contactsQuery.isLoading ? (
              <div className="flex justify-center py-8">
                <Spinner label="Loading contacts..." />
              </div>
            ) : contactsQuery.isError ? (
              <AlertBanner tone="danger">{contactsQuery.error.message}</AlertBanner>
            ) : (contactsQuery.data?.items.length ?? 0) === 0 ? (
              <EmptyState
                title="No designated contacts yet"
                description="Add trusted family members or legal representatives to configure release rules."
              />
            ) : (
              <ul className="divide-y divide-slate-100">
                {(contactsQuery.data?.items ?? []).map((contact) => (
                  <li
                    key={contact.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <div className="flex items-center gap-3">
                      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-indigo-100 text-xs font-semibold text-indigo-700">
                        {getInitials(contact.fullName)}
                      </span>
                      <div>
                        <p className="text-sm font-semibold text-slate-900">{contact.fullName}</p>
                        <p className="text-xs text-slate-600">
                          {contact.email} · {contact.relationship.replace('_', ' ')}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <Badge variant="success">
                        <UserCheck className="h-3 w-3" aria-hidden="true" />
                        Designated
                      </Badge>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Edit ${contact.fullName}`}
                        disabled={isSaving}
                        onClick={() => {
                          editOpRef.current += 1;
                          setEditingContact(contact);
                          setFormError(null);
                          form.reset({
                            fullName: contact.fullName,
                            email: contact.email,
                            relationship: contact.relationship,
                          });
                        }}
                      >
                        <Pencil className="h-4 w-4 text-slate-600" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove ${contact.fullName}`}
                        onClick={() =>
                          setDeleteTarget({ id: contact.id, fullName: contact.fullName })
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

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title="Remove Designated Contact?"
        description={`Removing ${deleteTarget?.fullName ?? 'this contact'} will fail if claims already reference them.`}
        confirmLabel="Remove Contact"
        destructive
        isPending={deleteContact.isPending}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
