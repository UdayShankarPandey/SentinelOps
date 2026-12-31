import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FlaskConical, ServerCrash } from 'lucide-react';
import { apiRequest } from '../../lib/apiClient';
import { useOrg } from '../../app/OrgContext';
import { canManageOperations, canManageOrg } from '../../lib/permissions';
import { FormField } from '../../components/forms/FormField';
import { Skeleton } from '../../components/feedback/States';
import { useToast } from '../../components/feedback/ToastContext';
import type { OrganizationDetail, SystemMetricsResponse } from '../../types/api';

export function SettingsPage() {
  const { activeOrgId, role } = useOrg();
  const isAdmin = canManageOrg(role);
  const canOperate = canManageOperations(role);
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const orgQuery = useQuery({
    queryKey: ['organization', activeOrgId],
    queryFn: () => apiRequest<OrganizationDetail>(`/organizations/${activeOrgId}`, { skipOrgHeader: true }),
    enabled: Boolean(activeOrgId),
  });

  const sysQuery = useQuery({
    queryKey: ['system-metrics'],
    queryFn: () => apiRequest<SystemMetricsResponse>('/system/metrics'),
    enabled: isAdmin,
    refetchInterval: 15_000,
  });

  const [form, setForm] = React.useState({
    name: '',
    retentionDaysHealthChecks: 30,
    retentionDaysMetrics: 30,
    alertQuotaPerHour: 200,
    allowedSkewSeconds: 300,
    sloTargetPercent: 99.9,
  });

  React.useEffect(() => {
    const o = orgQuery.data?.data;
    if (!o) return;
    setForm({
      name: o.name,
      retentionDaysHealthChecks: o.settings.retentionDaysHealthChecks,
      retentionDaysMetrics: o.settings.retentionDaysMetrics,
      alertQuotaPerHour: o.settings.alertQuotaPerHour,
      allowedSkewSeconds: o.settings.allowedSkewSeconds,
      sloTargetPercent: o.settings.sloTargetPercent,
    });
  }, [orgQuery.data]);

  const saveMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/organizations/${activeOrgId}`, {
        method: 'PATCH',
        skipOrgHeader: true,
        body: {
          name: form.name,
          settings: {
            retentionDaysHealthChecks: form.retentionDaysHealthChecks,
            retentionDaysMetrics: form.retentionDaysMetrics,
            alertQuotaPerHour: form.alertQuotaPerHour,
            allowedSkewSeconds: form.allowedSkewSeconds,
            sloTargetPercent: form.sloTargetPercent,
          },
        },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['organization', activeOrgId] });
      pushToast({ title: 'Organization settings saved', variant: 'success' });
    },
  });

  const simulateMutation = useMutation({
    mutationFn: (scenario: 'steady' | 'latency_spike' | 'outage' | 'recovery') =>
      apiRequest('/demo/seed-telemetry', {
        method: 'POST',
        body: { scenario, samplesCount: 5 },
      }),
    onSuccess: (_res, scenario) => {
      void queryClient.invalidateQueries({ queryKey: ['services'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      void queryClient.invalidateQueries({ queryKey: ['metrics'] });
      pushToast({
        title: `Simulated "${scenario}" emitted`,
        description: 'All samples explicitly tagged source="simulated".',
        variant: 'info',
      });
    },
  });

  if (orgQuery.isLoading) return <Skeleton className="h-64" />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-ink">Organization Settings</h1>
        <p className="text-xs text-ink-secondary">
          Configure retention, alert storm quotas, skew limits, and review platform observability.
        </p>
      </div>

      <form
        className="panel p-5 space-y-4 max-w-3xl"
        onSubmit={(e) => {
          e.preventDefault();
          saveMutation.mutate();
        }}
      >
        <FormField label="Organization Name">
          <input disabled={!isAdmin} className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </FormField>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <FormField label="Check Retention (days)">
            <input disabled={!isAdmin} type="number" min={1} max={365} className="input mono-num" value={form.retentionDaysHealthChecks} onChange={(e) => setForm({ ...form, retentionDaysHealthChecks: Number(e.target.value) })} />
          </FormField>
          <FormField label="Metric Retention (days)">
            <input disabled={!isAdmin} type="number" min={1} max={365} className="input mono-num" value={form.retentionDaysMetrics} onChange={(e) => setForm({ ...form, retentionDaysMetrics: Number(e.target.value) })} />
          </FormField>
          <FormField label="Alert Quota / Hour">
            <input disabled={!isAdmin} type="number" min={10} max={10000} className="input mono-num" value={form.alertQuotaPerHour} onChange={(e) => setForm({ ...form, alertQuotaPerHour: Number(e.target.value) })} />
          </FormField>
          <FormField label="Ingestion Clock Skew (s)">
            <input disabled={!isAdmin} type="number" min={30} max={3600} className="input mono-num" value={form.allowedSkewSeconds} onChange={(e) => setForm({ ...form, allowedSkewSeconds: Number(e.target.value) })} />
          </FormField>
          <FormField label="Default SLO Target (%)">
            <input disabled={!isAdmin} type="number" step={0.01} min={50} max={99.999} className="input mono-num" value={form.sloTargetPercent} onChange={(e) => setForm({ ...form, sloTargetPercent: Number(e.target.value) })} />
          </FormField>
        </div>
        <div className="flex justify-end">
          <button type="submit" disabled={!isAdmin || saveMutation.isPending} className="btn-primary text-xs">
            {saveMutation.isPending ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </form>

      {/* Demo Telemetry Controls */}
      <div className="panel border-violet-500/30 bg-violet-950/20 p-5 space-y-3 max-w-3xl">
        <div className="flex items-center gap-2 text-violet-200">
          <FlaskConical className="h-4 w-4" />
          <h2 className="text-sm font-semibold">Simulated Demo Telemetry Generator</h2>
        </div>
        <p className="text-xs text-ink-secondary">
          Emit deterministic synthetic samples strictly labelled <code className="font-mono">SIMULATED</code> to exercise alert evaluation, correlation, and recovery end-to-end.
        </p>
        <div className="flex flex-wrap gap-2">
          {(['steady', 'latency_spike', 'outage', 'recovery'] as const).map((sc) => (
            <button
              key={sc}
              type="button"
              disabled={!canOperate || simulateMutation.isPending}
              onClick={() => simulateMutation.mutate(sc)}
              className="btn-secondary text-xs"
            >
              Simulate {sc.replace('_', ' ')}
            </button>
          ))}
        </div>
      </div>

      {/* Internal System Observability (Admin only) */}
      {isAdmin && sysQuery.data && (
        <div className="panel p-5 space-y-4">
          <div className="flex items-center gap-2">
            <ServerCrash className="h-4 w-4 text-accent" />
            <h2 className="text-sm font-semibold text-ink">SentinelOps Internal Observability</h2>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
            <div className="rounded border border-border-subtle bg-canvas p-3">
              <p className="text-ink-muted">API Requests / Errors</p>
              <p className="mono-num mt-1 text-base font-semibold text-ink">
                {sysQuery.data.data.api.totalRequests} / {sysQuery.data.data.api.errorRequests}
              </p>
            </div>
            <div className="rounded border border-border-subtle bg-canvas p-3">
              <p className="text-ink-muted">API Avg / p95 Latency</p>
              <p className="mono-num mt-1 text-base font-semibold text-ink">
                {sysQuery.data.data.api.avgLatencyMs}ms / {sysQuery.data.data.api.p95LatencyMs}ms
              </p>
            </div>
            <div className="rounded border border-border-subtle bg-canvas p-3">
              <p className="text-ink-muted">MongoDB / Queue Driver</p>
              <p className="mono-num mt-1 text-sm font-semibold text-emerald-300">
                {sysQuery.data.data.dependencies.mongodb.ok ? 'UP' : 'DOWN'} · {sysQuery.data.data.dependencies.queue.driver}
              </p>
            </div>
            <div className="rounded border border-border-subtle bg-canvas p-3">
              <p className="text-ink-muted">Active Sockets</p>
              <p className="mono-num mt-1 text-base font-semibold text-ink">
                {sysQuery.data.data.sockets.connectedClients}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 text-xs">
            <div>
              <p className="mb-1.5 font-semibold text-ink-secondary">Queues</p>
              <div className="space-y-1">
                {sysQuery.data.data.queues.map((q) => (
                  <div key={q.name} className="flex justify-between rounded border border-border-subtle bg-canvas px-3 py-1.5 font-mono">
                    <span className="text-ink">{q.name}</span>
                    <span className="text-ink-muted">
                      w:{q.waiting} a:{q.active} ok:{q.completed} f:{q.failed}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <p className="mb-1.5 font-semibold text-ink-secondary">Worker Heartbeats</p>
              <div className="space-y-1">
                {sysQuery.data.data.workers.map((w) => (
                  <div key={w.id} className="flex justify-between rounded border border-border-subtle bg-canvas px-3 py-1.5 font-mono">
                    <span className="text-ink">{w.id}</span>
                    <span className={w.ageSeconds > 90 ? 'text-red-300' : 'text-emerald-300'}>
                      {w.ageSeconds}s ago · ok:{w.processedCount} f:{w.failedCount}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
