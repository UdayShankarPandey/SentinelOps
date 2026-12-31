import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2, UserPlus } from 'lucide-react';
import { apiRequest, ApiError } from '../../lib/apiClient';
import { useOrg } from '../../app/OrgContext';
import { canManageOrg } from '../../lib/permissions';
import { DataTable } from '../../components/data/DataControls';
import { ConfirmDialog, ErrorState, Skeleton } from '../../components/feedback/States';
import { FormField, Modal } from '../../components/forms/FormField';
import { useToast } from '../../components/feedback/ToastContext';
import type { OrgMember, Role } from '../../types/api';

export function TeamPage() {
  const { activeOrgId, role } = useOrg();
  const isAdmin = canManageOrg(role);
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [showInvite, setShowInvite] = React.useState(false);
  const [inviteForm, setInviteForm] = React.useState({ email: '', displayName: '', role: 'developer' as Role });
  const [inviteError, setInviteError] = React.useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = React.useState<OrgMember | null>(null);

  const query = useQuery({
    queryKey: ['members', activeOrgId],
    queryFn: () => apiRequest<OrgMember[]>(`/organizations/${activeOrgId}/members`),
    enabled: Boolean(activeOrgId),
  });

  const inviteMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/organizations/${activeOrgId}/members/invite`, {
        method: 'POST',
        body: inviteForm,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['members', activeOrgId] });
      setShowInvite(false);
      setInviteForm({ email: '', displayName: '', role: 'developer' });
      pushToast({ title: 'Member added', variant: 'success' });
    },
    onError: (err) => setInviteError(err instanceof ApiError ? err.message : 'Invite failed'),
  });

  const roleMutation = useMutation({
    mutationFn: ({ membershipId, newRole }: { membershipId: string; newRole: Role }) =>
      apiRequest(`/organizations/${activeOrgId}/members/${membershipId}`, {
        method: 'PATCH',
        body: { role: newRole },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['members', activeOrgId] });
      pushToast({
        title: 'Role updated',
        description: 'Takes effect immediately on API and Socket.IO authorization.',
        variant: 'success',
      });
    },
    onError: (err) =>
      pushToast({ title: 'Update rejected', description: err instanceof Error ? err.message : 'Error', variant: 'error' }),
  });

  const removeMutation = useMutation({
    mutationFn: (membershipId: string) =>
      apiRequest(`/organizations/${activeOrgId}/members/${membershipId}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['members', activeOrgId] });
      setRemoveTarget(null);
      pushToast({ title: 'Member removed', variant: 'success' });
    },
    onError: (err) =>
      pushToast({ title: 'Removal rejected', description: err instanceof Error ? err.message : 'Error', variant: 'error' }),
  });

  if (query.isLoading) return <Skeleton className="h-64" />;
  if (query.isError) {
    return (
      <ErrorState
        message={query.error instanceof Error ? query.error.message : 'Unable to load members'}
        onRetry={() => void query.refetch()}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Team &amp; Roles</h1>
          <p className="text-xs text-ink-secondary">
            Role changes are enforced immediately on every API request and active Socket.IO connection.
          </p>
        </div>
        <button
          type="button"
          disabled={!isAdmin}
          title={!isAdmin ? 'Admin role required' : undefined}
          onClick={() => setShowInvite(true)}
          className="btn-primary text-xs"
        >
          <UserPlus className="h-4 w-4" /> Invite Member
        </button>
      </div>

      <div className="panel overflow-hidden">
        <DataTable
          rows={query.data!.data}
          rowKey={(m) => m.id}
          columns={[
            {
              key: 'name',
              header: 'Member',
              render: (m) => (
                <div>
                  <p className="font-medium text-ink">{m.displayName}</p>
                  {m.email && <p className="font-mono text-2xs text-ink-muted">{m.email}</p>}
                </div>
              ),
            },
            {
              key: 'role',
              header: 'Role',
              render: (m) =>
                isAdmin ? (
                  <select
                    aria-label={`Role for ${m.displayName}`}
                    className="select text-xs py-1"
                    value={m.role}
                    onChange={(e) =>
                      roleMutation.mutate({ membershipId: m.id, newRole: e.target.value as Role })
                    }
                  >
                    <option value="admin">admin</option>
                    <option value="sre">sre</option>
                    <option value="developer">developer</option>
                    <option value="viewer">viewer</option>
                  </select>
                ) : (
                  <span className="rounded border border-border bg-canvas px-2 py-0.5 font-mono text-2xs uppercase text-ink-secondary">
                    {m.role}
                  </span>
                ),
            },
            {
              key: 'status',
              header: 'Status',
              render: (m) => (
                <span className="rounded bg-emerald-500/10 border border-emerald-500/30 px-2 py-0.5 text-2xs text-emerald-300">
                  {m.status}
                </span>
              ),
            },
            {
              key: 'actions',
              header: '',
              className: 'text-right',
              render: (m) =>
                isAdmin ? (
                  <button
                    type="button"
                    aria-label={`Remove ${m.displayName}`}
                    onClick={() => setRemoveTarget(m)}
                    className="btn-ghost p-1.5 text-ink-muted hover:text-red-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                ) : null,
            },
          ]}
        />
      </div>

      <Modal open={showInvite} title="Invite Team Member" onClose={() => setShowInvite(false)} size="md">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            inviteMutation.mutate();
          }}
        >
          {inviteError && (
            <div role="alert" className="rounded border border-red-500/40 bg-red-500/10 p-2.5 text-xs text-red-200">
              {inviteError}
            </div>
          )}
          <FormField label="Email" required>
            <input type="email" className="input" value={inviteForm.email} onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })} required />
          </FormField>
          <FormField label="Display Name (for new accounts)">
            <input className="input" value={inviteForm.displayName} onChange={(e) => setInviteForm({ ...inviteForm, displayName: e.target.value })} />
          </FormField>
          <FormField label="Role">
            <select className="select w-full" value={inviteForm.role} onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value as Role })}>
              <option value="viewer">viewer (Read-only)</option>
              <option value="developer">developer (Assigned incidents)</option>
              <option value="sre">sre (Services, alerts &amp; incidents)</option>
              <option value="admin">admin (Full org administration)</option>
            </select>
          </FormField>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setShowInvite(false)}>Cancel</button>
            <button type="submit" disabled={inviteMutation.isPending} className="btn-primary">Add Member</button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={removeTarget !== null}
        title={`Remove ${removeTarget?.displayName}?`}
        description="Access to organization APIs and Socket.IO rooms will be revoked immediately."
        confirmLabel="Remove Member"
        destructive
        isPending={removeMutation.isPending}
        onCancel={() => setRemoveTarget(null)}
        onConfirm={() => {
          if (removeTarget) removeMutation.mutate(removeTarget.id);
        }}
      />
    </div>
  );
}
