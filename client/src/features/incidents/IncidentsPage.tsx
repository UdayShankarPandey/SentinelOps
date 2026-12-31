import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import { apiRequest, ApiError } from '../../lib/apiClient';
import { useOrg } from '../../app/OrgContext';
import { canManageOperations } from '../../lib/permissions';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { formatRelativeTime } from '../../lib/format';
import { DataTable, FilterBar, Pagination } from '../../components/data/DataControls';
import {
  IncidentStatusBadge,
  SeverityBadge,
  SourceBadge,
} from '../../components/status/Badges';
import { EmptyState, ErrorState, Skeleton } from '../../components/feedback/States';
import { FormField, Modal } from '../../components/forms/FormField';
import { useToast } from '../../components/feedback/ToastContext';
import type {
  IncidentItem,
  IncidentSeverity,
  IncidentStatus,
  OrgMember,
  ServiceItem,
} from '../../types/api';

export function IncidentsPage() {
  const { role, activeOrgId } = useOrg();
  const canOperate = canManageOperations(role);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [status, setStatus] = React.useState('');
  const [severity, setSeverity] = React.useState('');
  const [assigneeId, setAssigneeId] = React.useState('');
  const [search, setSearch] = React.useState('');
  const [cursor, setCursor] = React.useState<string | undefined>(undefined);
  const [acc, setAcc] = React.useState<IncidentItem[]>([]);
  const [showCreate, setShowCreate] = React.useState(false);

  const [form, setForm] = React.useState({
    title: '',
    description: '',
    severity: 'high' as IncidentSeverity,
    owningTeam: 'platform',
    affectedServiceIds: [] as string[],
  });
  const [formError, setFormError] = React.useState<string | null>(null);

  const debouncedSearch = useDebouncedValue(search, 250);
  React.useEffect(() => setCursor(undefined), [status, severity, assigneeId, debouncedSearch]);

  const membersQuery = useQuery({
    queryKey: ['members', activeOrgId],
    queryFn: () => apiRequest<OrgMember[]>(`/organizations/${activeOrgId}/members`),
    enabled: Boolean(activeOrgId),
  });

  const servicesQuery = useQuery({
    queryKey: ['services'],
    queryFn: () => apiRequest<ServiceItem[]>('/services'),
  });

  const incidentsQuery = useQuery({
    queryKey: ['incidents', status, severity, assigneeId, debouncedSearch, cursor],
    queryFn: () =>
      apiRequest<IncidentItem[]>('/incidents', {
        query: { status, severity, assigneeId, search: debouncedSearch, cursor, limit: 25 },
      }),
  });

  React.useEffect(() => {
    if (!incidentsQuery.data) return;
    if (!cursor) setAcc(incidentsQuery.data.data);
    else {
      setAcc((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        return [...prev, ...incidentsQuery.data!.data.filter((x) => !seen.has(x.id))];
      });
    }
  }, [incidentsQuery.data, cursor]);

  const createMutation = useMutation({
    mutationFn: () =>
      apiRequest<IncidentItem>('/incidents', { method: 'POST', body: form }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['incidents'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      setShowCreate(false);
      pushToast({ title: `Opened ${res.data.incidentKey}`, variant: 'success' });
      navigate(`/incidents/${res.data.id}`);
    },
    onError: (err) => setFormError(err instanceof ApiError ? err.message : 'Failed to create incident'),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Incidents</h1>
          <p className="text-xs text-ink-secondary">
            Tracked response workflows with explicit state transitions, correlation rationale, and immutable timelines.
          </p>
        </div>
        <button
          type="button"
          disabled={!canOperate}
          onClick={() => setShowCreate(true)}
          className="btn-primary"
        >
          <Plus className="h-4 w-4" /> Open Incident
        </button>
      </div>

      <FilterBar>
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-2.5 top-2 h-4 w-4 text-ink-muted" />
          <input
            type="search"
            className="input pl-8"
            placeholder="Search by key (INC-1001) or title..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select aria-label="Status" className="select" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {(['open', 'acknowledged', 'investigating', 'monitoring', 'resolved', 'suppressed'] as IncidentStatus[]).map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <select aria-label="Severity" className="select" value={severity} onChange={(e) => setSeverity(e.target.value)}>
          <option value="">All severities</option>
          {(['critical', 'high', 'medium', 'low'] as IncidentSeverity[]).map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <select aria-label="Assignee" className="select" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
          <option value="">Any owner</option>
          {(membersQuery.data?.data ?? []).map((m) => (
            <option key={m.userId} value={m.userId}>{m.displayName}</option>
          ))}
        </select>
      </FilterBar>

      {incidentsQuery.isLoading && !cursor ? (
        <Skeleton className="h-64" />
      ) : incidentsQuery.isError ? (
        <ErrorState
          message={incidentsQuery.error instanceof Error ? incidentsQuery.error.message : 'Unable to load incidents'}
          onRetry={() => void incidentsQuery.refetch()}
        />
      ) : acc.length === 0 ? (
        <EmptyState
          title="No incidents found"
          description="Correlated alerts open incidents automatically, or SREs/Admins can open one manually."
        />
      ) : (
        <div className="panel overflow-hidden">
          <DataTable
            rows={acc}
            rowKey={(i) => i.id}
            onRowClick={(i) => navigate(`/incidents/${i.id}`)}
            columns={[
              {
                key: 'key',
                header: 'Incident',
                render: (i) => (
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <Link
                        to={`/incidents/${i.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="font-mono text-xs font-semibold text-accent hover:underline"
                      >
                        {i.incidentKey}
                      </Link>
                      <SourceBadge source={i.source} />
                    </div>
                    <p className="text-sm font-medium text-ink">{i.title}</p>
                  </div>
                ),
              },
              {
                key: 'severity',
                header: 'Severity',
                render: (i) => <SeverityBadge severity={i.severity} />,
              },
              {
                key: 'status',
                header: 'Status',
                render: (i) => <IncidentStatusBadge status={i.status} />,
              },
              {
                key: 'owner',
                header: 'Assignee',
                render: (i) => (
                  <span className="text-xs text-ink-secondary">
                    {i.assignee?.displayName ?? 'Unassigned'}
                  </span>
                ),
              },
              {
                key: 'alerts',
                header: 'Signals',
                render: (i) => <span className="mono-num text-xs text-ink">{i.alertIds.length} alert(s)</span>,
              },
              {
                key: 'opened',
                header: 'Opened',
                render: (i) => (
                  <span className="mono-num text-xs text-ink-muted">
                    {formatRelativeTime(i.openedAt)}
                  </span>
                ),
              },
            ]}
          />
          <Pagination
            hasMore={Boolean(incidentsQuery.data?.meta?.hasMore)}
            isLoading={incidentsQuery.isFetching}
            count={acc.length}
            onLoadMore={() => {
              if (incidentsQuery.data?.meta?.nextCursor) setCursor(incidentsQuery.data.meta.nextCursor);
            }}
          />
        </div>
      )}

      <Modal open={showCreate} title="Open Manual Incident" onClose={() => setShowCreate(false)}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
        >
          {formError && (
            <div role="alert" className="rounded border border-red-500/40 bg-red-500/10 p-2.5 text-xs text-red-200">
              {formError}
            </div>
          )}
          <FormField label="Incident Title" required>
            <input
              className="input"
              placeholder="Elevated 5xx errors on checkout API"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              required
            />
          </FormField>
          <FormField label="Description">
            <textarea
              rows={3}
              className="input"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </FormField>
          <div className="grid grid-cols-2 gap-4">
            <FormField label="Severity">
              <select
                className="select w-full"
                value={form.severity}
                onChange={(e) => setForm({ ...form, severity: e.target.value as IncidentSeverity })}
              >
                <option value="critical">critical</option>
                <option value="high">high</option>
                <option value="medium">medium</option>
                <option value="low">low</option>
              </select>
            </FormField>
            <FormField label="Owning Team">
              <input
                className="input"
                value={form.owningTeam}
                onChange={(e) => setForm({ ...form, owningTeam: e.target.value })}
              />
            </FormField>
          </div>
          <FormField label="Affected Services">
            <div className="max-h-32 overflow-y-auto rounded border border-border-strong bg-canvas p-2 space-y-1">
              {(servicesQuery.data?.data ?? []).map((svc) => (
                <label key={svc.id} className="flex items-center gap-2 text-xs text-ink-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.affectedServiceIds.includes(svc.id)}
                    onChange={(e) => {
                      const next = e.target.checked
                        ? [...form.affectedServiceIds, svc.id]
                        : form.affectedServiceIds.filter((sid) => sid !== svc.id);
                      setForm({ ...form, affectedServiceIds: next });
                    }}
                  />
                  <span>{svc.name}</span>
                </label>
              ))}
            </div>
          </FormField>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setShowCreate(false)}>
              Cancel
            </button>
            <button type="submit" disabled={createMutation.isPending} className="btn-primary">
              Create Incident
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
