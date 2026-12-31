import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { apiRequest } from '../../lib/apiClient';
import { useOrg } from '../../app/OrgContext';
import { canManageOperations } from '../../lib/permissions';
import { formatDateTime } from '../../lib/format';
import { EmptyState, ErrorState, Skeleton } from '../../components/feedback/States';
import { FormField, Modal } from '../../components/forms/FormField';
import { useToast } from '../../components/feedback/ToastContext';
import type {
  IncidentSeverity,
  OnCallPolicyItem,
  OrgMember,
  ServiceItem,
  SuppressionWindowItem,
} from '../../types/api';

export function OnCallPoliciesPage() {
  const { role, activeOrgId } = useOrg();
  const canOperate = canManageOperations(role);
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [showCreatePolicy, setShowCreatePolicy] = React.useState(false);
  const [showCreateWindow, setShowCreateWindow] = React.useState(false);

  const [pForm, setPForm] = React.useState({
    name: '',
    description: '',
    team: 'platform',
    notifyRole: 'sre',
    escalationDelay: 15,
    severityFilter: ['critical', 'high'] as IncidentSeverity[],
  });

  const [wForm, setWForm] = React.useState({
    name: '',
    reason: '',
    serviceId: '',
    durationMinutes: 60,
  });

  const policiesQuery = useQuery({
    queryKey: ['on-call-policies'],
    queryFn: () => apiRequest<OnCallPolicyItem[]>('/on-call-policies'),
  });

  const windowsQuery = useQuery({
    queryKey: ['suppressions'],
    queryFn: () => apiRequest<SuppressionWindowItem[]>('/suppressions'),
  });

  const servicesQuery = useQuery({
    queryKey: ['services'],
    queryFn: () => apiRequest<ServiceItem[]>('/services'),
  });

  const membersQuery = useQuery({
    queryKey: ['members', activeOrgId],
    queryFn: () => apiRequest<OrgMember[]>(`/organizations/${activeOrgId}/members`),
    enabled: Boolean(activeOrgId),
  });

  const createPolicy = useMutation({
    mutationFn: () =>
      apiRequest('/on-call-policies', {
        method: 'POST',
        body: {
          name: pForm.name,
          description: pForm.description,
          team: pForm.team,
          severityFilter: pForm.severityFilter,
          escalationSteps: [
            { order: 1, delayMinutes: 0, targetUserIds: [], notifyRole: pForm.notifyRole },
            { order: 2, delayMinutes: pForm.escalationDelay, targetUserIds: [], notifyRole: 'admin' },
          ],
          enabled: true,
        },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['on-call-policies'] });
      setShowCreatePolicy(false);
      pushToast({ title: 'On-call policy created', variant: 'success' });
    },
  });

  const deletePolicy = useMutation({
    mutationFn: (id: string) => apiRequest(`/on-call-policies/${id}`, { method: 'DELETE' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['on-call-policies'] }),
  });

  const createWindow = useMutation({
    mutationFn: () => {
      const start = new Date();
      const end = new Date(start.getTime() + wForm.durationMinutes * 60_000);
      return apiRequest('/suppressions', {
        method: 'POST',
        body: {
          name: wForm.name,
          reason: wForm.reason,
          serviceIds: wForm.serviceId ? [wForm.serviceId] : [],
          startsAt: start.toISOString(),
          endsAt: end.toISOString(),
        },
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['suppressions'] });
      setShowCreateWindow(false);
      pushToast({ title: 'Suppression window active', variant: 'success' });
    },
  });

  const deleteWindow = useMutation({
    mutationFn: (id: string) => apiRequest(`/suppressions/${id}`, { method: 'DELETE' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['suppressions'] }),
  });

  const memberMap = new Map((membersQuery.data?.data ?? []).map((m) => [m.userId, m.displayName]));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">On-call Policies &amp; Suppressions</h1>
          <p className="text-xs text-ink-secondary">
            Manage escalation policies and alert storm suppression windows.
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" disabled={!canOperate} onClick={() => setShowCreateWindow(true)} className="btn-secondary text-xs">
            <Plus className="h-3.5 w-3.5" /> Suppression Window
          </button>
          <button type="button" disabled={!canOperate} onClick={() => setShowCreatePolicy(true)} className="btn-primary text-xs">
            <Plus className="h-3.5 w-3.5" /> New Policy
          </button>
        </div>
      </div>

      {/* Policies */}
      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-ink">Escalation Policies</h2>
        {policiesQuery.isLoading ? (
          <Skeleton className="h-32" />
        ) : policiesQuery.isError ? (
          <ErrorState message="Failed to load policies" onRetry={() => void policiesQuery.refetch()} />
        ) : (policiesQuery.data?.data ?? []).length === 0 ? (
          <EmptyState title="No on-call policies" description="Create an escalation policy for critical and high severity incidents." />
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {(policiesQuery.data?.data ?? []).map((p) => (
              <div key={p.id} className="panel p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-ink">{p.name}</h3>
                    <p className="font-mono text-2xs text-ink-muted">Team: {p.team}</p>
                  </div>
                  {canOperate && (
                    <button
                      type="button"
                      aria-label="Delete policy"
                      onClick={() => deletePolicy.mutate(p.id)}
                      className="text-ink-muted hover:text-red-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
                {p.description && <p className="text-xs text-ink-secondary">{p.description}</p>}
                <div className="space-y-1 border-t border-border-subtle pt-2 text-xs">
                  {p.escalationSteps.map((s) => (
                    <div key={s.order} className="flex justify-between text-ink-secondary">
                      <span>
                        Step {s.order}: notify{' '}
                        <span className="font-mono text-ink">
                          {s.targetUserIds.length > 0
                            ? s.targetUserIds.map((id) => memberMap.get(id) ?? id).join(', ')
                            : s.notifyRole ?? 'on-call'}
                        </span>
                      </span>
                      <span className="mono-num text-ink-muted">+{s.delayMinutes}m</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Suppression windows */}
      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-ink">Alert Suppression Windows</h2>
        {(windowsQuery.data?.data ?? []).length === 0 ? (
          <EmptyState title="No suppression windows" description="Schedule maintenance or load-test windows to suppress expected alert noise." />
        ) : (
          <div className="panel divide-y divide-border-subtle">
            {(windowsQuery.data?.data ?? []).map((w) => (
              <div key={w.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                <div>
                  <p className="font-medium text-ink">{w.name}</p>
                  <p className="text-ink-secondary">{w.reason}</p>
                  <p className="mono-num text-2xs text-ink-muted mt-0.5">
                    {formatDateTime(w.startsAt)} → {formatDateTime(w.endsAt)} ·{' '}
                    {w.serviceIds.length === 0 ? 'All services' : `${w.serviceIds.length} service(s)`}
                  </p>
                </div>
                {canOperate && (
                  <button
                    type="button"
                    aria-label="Delete suppression window"
                    onClick={() => deleteWindow.mutate(w.id)}
                    className="btn-ghost p-1.5 text-ink-muted hover:text-red-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <Modal open={showCreatePolicy} title="New On-call Policy" onClose={() => setShowCreatePolicy(false)} size="md">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            createPolicy.mutate();
          }}
        >
          <FormField label="Policy Name" required>
            <input className="input" value={pForm.name} onChange={(e) => setPForm({ ...pForm, name: e.target.value })} required />
          </FormField>
          <FormField label="Team" required>
            <input className="input" value={pForm.team} onChange={(e) => setPForm({ ...pForm, team: e.target.value })} required />
          </FormField>
          <FormField label="Description">
            <input className="input" value={pForm.description} onChange={(e) => setPForm({ ...pForm, description: e.target.value })} />
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Primary Role">
              <select className="select w-full" value={pForm.notifyRole} onChange={(e) => setPForm({ ...pForm, notifyRole: e.target.value })}>
                <option value="sre">sre</option>
                <option value="admin">admin</option>
                <option value="developer">developer</option>
              </select>
            </FormField>
            <FormField label="Admin Escalate (min)">
              <input type="number" min={1} className="input mono-num" value={pForm.escalationDelay} onChange={(e) => setPForm({ ...pForm, escalationDelay: Number(e.target.value) })} />
            </FormField>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setShowCreatePolicy(false)}>Cancel</button>
            <button type="submit" disabled={createPolicy.isPending} className="btn-primary">Create Policy</button>
          </div>
        </form>
      </Modal>

      <Modal open={showCreateWindow} title="Create Suppression Window" onClose={() => setShowCreateWindow(false)} size="md">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            createWindow.mutate();
          }}
        >
          <FormField label="Window Name" required>
            <input className="input" placeholder="Database Maintenance" value={wForm.name} onChange={(e) => setWForm({ ...wForm, name: e.target.value })} required />
          </FormField>
          <FormField label="Reason" required>
            <textarea rows={2} className="input" value={wForm.reason} onChange={(e) => setWForm({ ...wForm, reason: e.target.value })} required />
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Service Scope">
              <select className="select w-full" value={wForm.serviceId} onChange={(e) => setWForm({ ...wForm, serviceId: e.target.value })}>
                <option value="">All services</option>
                {(servicesQuery.data?.data ?? []).map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </FormField>
            <FormField label="Duration (minutes)">
              <input type="number" min={5} max={10080} className="input mono-num" value={wForm.durationMinutes} onChange={(e) => setWForm({ ...wForm, durationMinutes: Number(e.target.value) })} />
            </FormField>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setShowCreateWindow(false)}>Cancel</button>
            <button type="submit" disabled={createWindow.isPending} className="btn-primary">Activate Window</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
