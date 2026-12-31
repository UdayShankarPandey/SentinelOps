import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Play, Plus, Search, Server } from 'lucide-react';
import { apiRequest, ApiError } from '../../lib/apiClient';
import { useOrg } from '../../app/OrgContext';
import { canManageOperations } from '../../lib/permissions';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { formatRelativeTime } from '../../lib/format';
import { DataTable, FilterBar } from '../../components/data/DataControls';
import {
  FreshnessIndicator,
  ServiceStatusBadge,
  SourceBadge,
} from '../../components/status/Badges';
import { EmptyState, ErrorState, Skeleton } from '../../components/feedback/States';
import { FormField, Modal } from '../../components/forms/FormField';
import { useToast } from '../../components/feedback/ToastContext';
import type { ServiceEnvironment, ServiceItem, ServiceStatus } from '../../types/api';

export function ServicesPage() {
  const { role, activeOrg } = useOrg();
  const canOperate = canManageOperations(role);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [search, setSearch] = React.useState('');
  const [envFilter, setEnvFilter] = React.useState<string>('');
  const [statusFilter, setStatusFilter] = React.useState<string>('');
  const [showCreate, setShowCreate] = React.useState(false);
  const debouncedSearch = useDebouncedValue(search, 250);

  // Create form state
  const [form, setForm] = React.useState({
    name: '',
    baseUrl: '',
    healthPath: '/health',
    environment: (activeOrg?.isDemo ? 'demo' : 'production') as ServiceEnvironment,
    ownerTeam: 'platform',
    intervalSeconds: 60,
    timeoutMs: 5000,
    sloTargetPercent: 99.9,
    isSimulated: Boolean(activeOrg?.isDemo),
  });
  const [formError, setFormError] = React.useState<string | null>(null);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['services', debouncedSearch, envFilter, statusFilter],
    queryFn: () =>
      apiRequest<ServiceItem[]>('/services', {
        query: {
          search: debouncedSearch,
          environment: envFilter,
          status: statusFilter,
        },
      }),
  });

  const createMutation = useMutation({
    mutationFn: () => apiRequest<ServiceItem>('/services', { method: 'POST', body: form }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['services'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      setShowCreate(false);
      setFormError(null);
      pushToast({ title: 'Service registered', description: res.data.name, variant: 'success' });
      navigate(`/services/${res.data.id}`);
    },
    onError: (err) => {
      setFormError(err instanceof ApiError ? err.message : 'Could not register service');
    },
  });

  const checkNowMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/services/${id}/check-now`, { method: 'POST' }),
    onSuccess: () => {
      pushToast({ title: 'Health check queued', description: 'Worker will execute shortly.', variant: 'info' });
    },
    onError: (err) => {
      pushToast({
        title: 'Check failed to queue',
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    },
  });

  const services = data?.data ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">Services</h1>
          <p className="text-xs text-ink-secondary">
            Registered HTTP services monitored with SSRF-protected scheduled probes.
          </p>
        </div>
        <button
          type="button"
          disabled={!canOperate}
          title={!canOperate ? 'Requires SRE or Admin role' : undefined}
          onClick={() => setShowCreate(true)}
          className="btn-primary"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Register Service
        </button>
      </div>

      <FilterBar>
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-2.5 top-2 h-4 w-4 text-ink-muted" aria-hidden="true" />
          <input
            type="search"
            className="input pl-8"
            placeholder="Filter by name, key, team, or tag..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          aria-label="Filter by environment"
          className="select"
          value={envFilter}
          onChange={(e) => setEnvFilter(e.target.value)}
        >
          <option value="">All environments</option>
          {(['production', 'staging', 'development', 'demo'] as ServiceEnvironment[]).map((env) => (
            <option key={env} value={env}>
              {env}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by status"
          className="select"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="">All statuses</option>
          {(['healthy', 'degraded', 'down', 'paused', 'unknown'] as ServiceStatus[]).map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </select>
      </FilterBar>

      {isLoading ? (
        <Skeleton className="h-64" />
      ) : isError ? (
        <ErrorState
          message={error instanceof Error ? error.message : 'Unable to fetch services'}
          onRetry={() => void refetch()}
        />
      ) : services.length === 0 ? (
        <EmptyState
          title="No services registered"
          description="Register your first HTTP service endpoint to begin scheduled availability and latency checks."
          icon={<Server className="h-5 w-5" />}
          action={
            canOperate ? (
              <button type="button" onClick={() => setShowCreate(true)} className="btn-primary">
                Register Service
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="panel overflow-hidden">
          <DataTable
            rows={services}
            rowKey={(s) => s.id}
            onRowClick={(s) => navigate(`/services/${s.id}`)}
            columns={[
              {
                key: 'name',
                header: 'Service',
                render: (s) => (
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <Link
                        to={`/services/${s.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="font-medium text-ink hover:text-accent"
                      >
                        {s.name}
                      </Link>
                      <SourceBadge source={s.source} />
                    </div>
                    <p className="font-mono text-2xs text-ink-muted">{s.serviceKey} · {s.ownerTeam}</p>
                  </div>
                ),
              },
              {
                key: 'status',
                header: 'Status',
                render: (s) => <ServiceStatusBadge status={s.currentStatus} />,
              },
              {
                key: 'env',
                header: 'Environment',
                render: (s) => (
                  <span className="rounded border border-border bg-canvas px-1.5 py-0.5 font-mono text-2xs text-ink-secondary">
                    {s.environment}
                  </span>
                ),
              },
              {
                key: 'latency',
                header: 'Latency',
                render: (s) => (
                  <span className="mono-num text-xs text-ink">
                    {s.lastLatencyMs !== null ? `${s.lastLatencyMs}ms` : '—'}
                  </span>
                ),
              },
              {
                key: 'freshness',
                header: 'Last Check / Freshness',
                render: (s) => (
                  <div className="space-y-0.5">
                    <FreshnessIndicator freshness={s.freshness} />
                    <p className="mono-num text-2xs text-ink-muted">
                      {formatRelativeTime(s.lastCheckedAt)} (every {s.intervalSeconds}s)
                    </p>
                  </div>
                ),
              },
              {
                key: 'actions',
                header: 'Actions',
                className: 'text-right',
                render: (s) => (
                  <button
                    type="button"
                    disabled={!canOperate || checkNowMutation.isPending}
                    onClick={(e) => {
                      e.stopPropagation();
                      checkNowMutation.mutate(s.id);
                    }}
                    className="btn-secondary py-1 text-xs"
                  >
                    <Play className="h-3 w-3" aria-hidden="true" />
                    Check now
                  </button>
                ),
              },
            ]}
          />
        </div>
      )}

      <Modal
        open={showCreate}
        title="Register HTTP Service"
        description="Outbound checks strictly allow http/https and block private/loopback/metadata IPs unless explicitly configured."
        onClose={() => setShowCreate(false)}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
        >
          {formError && (
            <div role="alert" className="rounded border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-200">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="Display Name" htmlFor="svc-name" required>
              <input
                id="svc-name"
                className="input"
                placeholder="Checkout API"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                required
              />
            </FormField>
            <FormField label="Owner Team" htmlFor="svc-team" required>
              <input
                id="svc-team"
                className="input"
                value={form.ownerTeam}
                onChange={(e) => setForm({ ...form, ownerTeam: e.target.value })}
                required
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <FormField label="Base URL" htmlFor="svc-url" required hint="Must be public HTTP/HTTPS unless simulated.">
                <input
                  id="svc-url"
                  type="url"
                  className="input font-mono text-xs"
                  placeholder="https://api.example.com"
                  value={form.baseUrl}
                  onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
                  required
                />
              </FormField>
            </div>
            <FormField label="Health Path" htmlFor="svc-path">
              <input
                id="svc-path"
                className="input font-mono text-xs"
                value={form.healthPath}
                onChange={(e) => setForm({ ...form, healthPath: e.target.value })}
              />
            </FormField>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <FormField label="Environment" htmlFor="svc-env">
              <select
                id="svc-env"
                className="select w-full"
                value={form.environment}
                onChange={(e) =>
                  setForm({ ...form, environment: e.target.value as ServiceEnvironment })
                }
              >
                <option value="production">production</option>
                <option value="staging">staging</option>
                <option value="development">development</option>
                <option value="demo">demo</option>
              </select>
            </FormField>
            <FormField label="Interval (s)" htmlFor="svc-interval" hint="Min 30s">
              <input
                id="svc-interval"
                type="number"
                min={30}
                max={3600}
                className="input mono-num"
                value={form.intervalSeconds}
                onChange={(e) => setForm({ ...form, intervalSeconds: Number(e.target.value) })}
              />
            </FormField>
            <FormField label="Timeout (ms)" htmlFor="svc-timeout">
              <input
                id="svc-timeout"
                type="number"
                min={500}
                max={30000}
                className="input mono-num"
                value={form.timeoutMs}
                onChange={(e) => setForm({ ...form, timeoutMs: Number(e.target.value) })}
              />
            </FormField>
            <FormField label="SLO Target %" htmlFor="svc-slo">
              <input
                id="svc-slo"
                type="number"
                step={0.01}
                min={50}
                max={99.999}
                className="input mono-num"
                value={form.sloTargetPercent}
                onChange={(e) => setForm({ ...form, sloTargetPercent: Number(e.target.value) })}
              />
            </FormField>
          </div>

          <label className="flex items-center gap-2 text-xs text-ink-secondary cursor-pointer">
            <input
              type="checkbox"
              checked={form.isSimulated}
              onChange={(e) => setForm({ ...form, isSimulated: e.target.checked })}
            />
            <span>Simulated demo service (emits synthetic probes clearly labelled SIMULATED)</span>
          </label>

          <div className="flex justify-end gap-2 pt-2 border-t border-border">
            <button type="button" onClick={() => setShowCreate(false)} className="btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={createMutation.isPending} className="btn-primary">
              {createMutation.isPending ? 'Registering...' : 'Register Service'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
