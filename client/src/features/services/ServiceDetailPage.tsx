import React from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Pause, Play, Trash2 } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiRequest } from '../../lib/apiClient';
import { useOrg } from '../../app/OrgContext';
import { canManageOperations } from '../../lib/permissions';
import { useTimeRange } from '../../hooks/useTimeRange';
import { formatDateTime, formatShortTime } from '../../lib/format';
import { DataTable, Pagination, TimeRangePicker } from '../../components/data/DataControls';
import {
  FreshnessIndicator,
  ServiceStatusBadge,
  SourceBadge,
} from '../../components/status/Badges';
import { ConfirmDialog, ErrorState, Skeleton } from '../../components/feedback/States';
import { useToast } from '../../components/feedback/ToastContext';
import type {
  HealthCheckItem,
  MetricsQueryResponse,
  ServiceImpactResponse,
  ServiceItem,
} from '../../types/api';

export function ServiceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { role } = useOrg();
  const canOperate = canManageOperations(role);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const range = useTimeRange('24h');

  const [cursor, setCursor] = React.useState<string | undefined>(undefined);
  const [checksAcc, setChecksAcc] = React.useState<HealthCheckItem[]>([]);
  const [confirmDelete, setConfirmDelete] = React.useState(false);

  const svcQuery = useQuery({
    queryKey: ['services', id],
    queryFn: () => apiRequest<ServiceItem>(`/services/${id}`),
    enabled: Boolean(id),
  });

  const checksQuery = useQuery({
    queryKey: ['service-checks', id, cursor],
    queryFn: () =>
      apiRequest<HealthCheckItem[]>(`/services/${id}/checks`, {
        query: { limit: 20, cursor },
      }),
    enabled: Boolean(id),
  });

  React.useEffect(() => {
    if (!checksQuery.data) return;
    if (!cursor) {
      setChecksAcc(checksQuery.data.data);
    } else {
      setChecksAcc((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        return [...prev, ...checksQuery.data!.data.filter((x) => !seen.has(x.id))];
      });
    }
  }, [checksQuery.data, cursor]);

  const metricsQuery = useQuery({
    queryKey: ['metrics', 'service', id, range.rangeKey],
    queryFn: () =>
      apiRequest<MetricsQueryResponse>(`/services/${id}/metrics`, {
        query: { metricName: 'http_latency_ms', from: range.from, to: range.to, limit: 200 },
      }),
    enabled: Boolean(id),
  });

  const impactQuery = useQuery({
    queryKey: ['topology', 'impact', id],
    queryFn: () => apiRequest<ServiceImpactResponse>(`/services/${id}/impact`),
    enabled: Boolean(id),
  });

  const checkNowMutation = useMutation({
    mutationFn: () => apiRequest(`/services/${id}/check-now`, { method: 'POST' }),
    onSuccess: () => pushToast({ title: 'Immediate check queued', variant: 'info' }),
  });

  const toggleMutation = useMutation({
    mutationFn: (enabled: boolean) =>
      apiRequest<ServiceItem>(`/services/${id}`, { method: 'PATCH', body: { enabled } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['services'] });
      pushToast({ title: 'Service updated', variant: 'success' });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => apiRequest(`/services/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['services'] });
      pushToast({ title: 'Service deleted', variant: 'success' });
      navigate('/services');
    },
  });

  if (svcQuery.isLoading) return <Skeleton className="h-96" />;
  if (svcQuery.isError) {
    return (
      <ErrorState
        message={svcQuery.error instanceof Error ? svcQuery.error.message : 'Service not found'}
        onRetry={() => void svcQuery.refetch()}
      />
    );
  }

  const svc = svcQuery.data!.data;
  const chartData = (metricsQuery.data?.data.samples ?? []).map((s) => ({
    label: formatShortTime(s.timestamp),
    value: s.value,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <Link to="/services" className="inline-flex items-center gap-1 text-xs text-ink-secondary hover:text-accent">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to services
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold text-ink">{svc.name}</h1>
            <ServiceStatusBadge status={svc.currentStatus} />
            <SourceBadge source={svc.source} />
            <FreshnessIndicator freshness={svc.freshness} />
          </div>
          <p className="font-mono text-xs text-ink-muted">{svc.url}</p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!canOperate || checkNowMutation.isPending}
            onClick={() => checkNowMutation.mutate()}
            className="btn-primary text-xs"
          >
            <Play className="h-3.5 w-3.5" /> Check now
          </button>
          <button
            type="button"
            disabled={!canOperate || toggleMutation.isPending}
            onClick={() => toggleMutation.mutate(!svc.enabled)}
            className="btn-secondary text-xs"
          >
            {svc.enabled ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {svc.enabled ? 'Pause' : 'Resume'}
          </button>
          <button
            type="button"
            disabled={!canOperate}
            onClick={() => setConfirmDelete(true)}
            className="btn-danger text-xs"
          >
            <Trash2 className="h-3.5 w-3.5" /> Delete
          </button>
        </div>
      </div>

      {/* Snapshot metadata */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="panel p-3.5">
          <p className="text-2xs uppercase text-ink-muted">Last Latency</p>
          <p className="mono-num mt-1 text-lg font-semibold text-ink">
            {svc.lastLatencyMs !== null ? `${svc.lastLatencyMs}ms` : '—'}
          </p>
        </div>
        <div className="panel p-3.5">
          <p className="text-2xs uppercase text-ink-muted">Last HTTP Status</p>
          <p className="mono-num mt-1 text-lg font-semibold text-ink">
            {svc.lastStatusCode ?? '—'}
          </p>
        </div>
        <div className="panel p-3.5">
          <p className="text-2xs uppercase text-ink-muted">SLO Target</p>
          <p className="mono-num mt-1 text-lg font-semibold text-ink">{svc.sloTargetPercent}%</p>
        </div>
        <div className="panel p-3.5">
          <p className="text-2xs uppercase text-ink-muted">Schedule / Team</p>
          <p className="mt-1 text-sm font-medium text-ink">
            Every {svc.intervalSeconds}s · {svc.ownerTeam}
          </p>
        </div>
      </div>

      {/* Latency chart */}
      <div className="panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-ink">HTTP Latency ({range.label})</h2>
            <p className="text-xs text-ink-muted">
              Sources: {metricsQuery.data?.data.sourcesPresent.join(', ') || 'none'}
            </p>
          </div>
          <TimeRangePicker value={range.rangeKey} onChange={range.setRangeKey} />
        </div>
        <div className="h-60 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1a2330" />
              <XAxis dataKey="label" tick={{ fill: '#6c7a8d', fontSize: 11 }} />
              <YAxis tick={{ fill: '#6c7a8d', fontSize: 11 }} tickFormatter={(v) => `${v}ms`} width={56} />
              <Tooltip
                contentStyle={{ backgroundColor: '#141b25', borderColor: '#334155', fontSize: '12px' }}
              />
              <Line
                type="monotone"
                dataKey="value"
                name="Latency (ms)"
                stroke="#38bdf8"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Impact Context */}
      {impactQuery.data && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="panel p-4 space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
              Upstream Dependencies ({impactQuery.data.data.upstream.length})
            </h3>
            {impactQuery.data.data.upstream.length === 0 ? (
              <p className="text-xs text-ink-muted">No upstream dependencies mapped.</p>
            ) : (
              <ul className="space-y-1.5 text-xs">
                {impactQuery.data.data.upstream.map((u) => (
                  <li key={u.id} className="flex items-center justify-between rounded border border-border-subtle px-2.5 py-1.5">
                    <Link to={`/services/${u.id}`} className="text-accent hover:underline">
                      {u.name}
                    </Link>
                    <span className="font-mono text-2xs text-ink-muted">{u.path.join(' → ')}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="panel p-4 space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
              Downstream Impact Blast Radius ({impactQuery.data.data.downstreamImpacted.length})
            </h3>
            {impactQuery.data.data.downstreamImpacted.length === 0 ? (
              <p className="text-xs text-ink-muted">No downstream dependents mapped.</p>
            ) : (
              <ul className="space-y-1.5 text-xs">
                {impactQuery.data.data.downstreamImpacted.map((d) => (
                  <li key={d.id} className="flex items-center justify-between rounded border border-border-subtle px-2.5 py-1.5">
                    <Link to={`/services/${d.id}`} className="text-accent hover:underline">
                      {d.name}
                    </Link>
                    <span className="font-mono text-2xs text-ink-muted">{d.path.join(' → ')}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Check history */}
      <div className="panel overflow-hidden">
        <div className="border-b border-border px-4 py-3">
          <h2 className="text-sm font-semibold text-ink">Health Check History</h2>
        </div>
        <DataTable
          rows={checksAcc}
          rowKey={(c) => c.id}
          columns={[
            {
              key: 'time',
              header: 'Checked At',
              render: (c) => <span className="mono-num text-xs text-ink">{formatDateTime(c.checkedAt)}</span>,
            },
            {
              key: 'status',
              header: 'Outcome',
              render: (c) => (
                <ServiceStatusBadge
                  status={c.status === 'up' ? 'healthy' : c.status === 'degraded' ? 'degraded' : 'down'}
                />
              ),
            },
            {
              key: 'code',
              header: 'HTTP',
              render: (c) => <span className="mono-num text-xs">{c.statusCode ?? '—'}</span>,
            },
            {
              key: 'latency',
              header: 'Latency',
              render: (c) => <span className="mono-num text-xs">{c.latencyMs}ms</span>,
            },
            {
              key: 'source',
              header: 'Source',
              render: (c) => <SourceBadge source={c.source} />,
            },
            {
              key: 'err',
              header: 'Failure Detail',
              render: (c) =>
                c.errorCode ? (
                  <span className="font-mono text-2xs text-red-300">
                    {c.errorCode}: {c.errorMessage}
                  </span>
                ) : (
                  <span className="text-xs text-ink-muted">—</span>
                ),
            },
          ]}
        />
        <Pagination
          hasMore={Boolean(checksQuery.data?.meta?.hasMore)}
          isLoading={checksQuery.isFetching}
          count={checksAcc.length}
          onLoadMore={() => {
            if (checksQuery.data?.meta?.nextCursor) {
              setCursor(checksQuery.data.meta.nextCursor);
            }
          }}
        />
      </div>

      <ConfirmDialog
        open={confirmDelete}
        title={`Delete ${svc.name}?`}
        description="This removes the service definition from scheduled monitoring. Historical records remain subject to retention."
        confirmLabel="Delete Service"
        destructive
        isPending={deleteMutation.isPending}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => deleteMutation.mutate()}
      />
    </div>
  );
}
