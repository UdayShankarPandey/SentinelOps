import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertOctagon,
  ArrowRight,
  Clock,
  Server,
  ShieldAlert,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiRequest } from '../../lib/apiClient';
import { formatPercent, formatRelativeTime, formatShortTime } from '../../lib/format';
import { MetricCard } from '../../components/data/DataControls';
import {
  AlertStatusBadge,
  IncidentStatusBadge,
  SeverityBadge,
  SourceBadge,
} from '../../components/status/Badges';
import { EmptyState, ErrorState, Skeleton } from '../../components/feedback/States';
import type { OverviewResponse } from '../../types/api';

export function CommandCenterPage() {
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['overview'],
    queryFn: () => apiRequest<OverviewResponse>('/analytics/overview'),
    refetchInterval: 30_000,
  });

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-56" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
        <Skeleton className="h-72" />
      </div>
    );
  }

  if (isError) {
    return (
      <ErrorState
        message={error instanceof Error ? error.message : 'Failed to load Command Center'}
        onRetry={() => void refetch()}
      />
    );
  }

  const ov = data!.data;
  const chartData = ov.trend24h.map((pt) => ({
    label: formatShortTime(pt.timestamp),
    latency: pt.avgLatencyMs ?? 0,
    availability: pt.availabilityPercent ?? 100,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">Command Center</h1>
          <p className="text-xs text-ink-secondary">
            Real-time operational health across registered services (24h rolling window).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <SourceBadge source={ov.hasSimulatedData ? 'simulated' : 'live'} />
          <Link to="/services" className="btn-secondary text-xs">
            View Services <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          label="Services Healthy"
          value={`${ov.services.healthy}/${ov.services.total}`}
          sublabel={`${ov.services.down} down · ${ov.services.degraded} degraded · ${ov.services.paused} paused`}
          icon={<Server className="h-4 w-4" />}
          tone={ov.services.down > 0 ? 'danger' : ov.services.degraded > 0 ? 'warning' : 'healthy'}
        />
        <MetricCard
          label="Open Incidents"
          value={ov.openIncidentsCount}
          sublabel={`MTTA ${ov.mttaMinutes24h ?? '—'}m · MTTR ${ov.mttrMinutes24h ?? '—'}m`}
          icon={<ShieldAlert className="h-4 w-4" />}
          tone={ov.openIncidentsCount > 0 ? 'danger' : 'healthy'}
        />
        <MetricCard
          label="Active Alerts"
          value={ov.activeAlertsCount}
          sublabel="Deduplicated by active fingerprint"
          icon={<AlertOctagon className="h-4 w-4" />}
          tone={ov.activeAlertsCount > 0 ? 'warning' : 'default'}
        />
        <MetricCard
          label="24h Availability / Avg Latency"
          value={formatPercent(ov.availabilityPercent24h)}
          sublabel={`Avg response latency: ${ov.avgLatencyMs24h !== null ? `${ov.avgLatencyMs24h}ms` : '—'}`}
          icon={<Activity className="h-4 w-4" />}
        />
      </div>

      {/* Latency Trend */}
      <div className="panel p-4">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-ink">HTTP Latency Trend (24h)</h2>
            <p className="text-xs text-ink-muted">
              Hourly bucket average across eligible checks in UTC storage, displayed in local time.
            </p>
          </div>
          <Link to="/metrics" className="text-xs text-accent hover:underline">
            Open Metrics Explorer →
          </Link>
        </div>

        {chartData.length === 0 ? (
          <EmptyState
            title="No telemetry yet"
            description="Register a service and run a health check, or generate clearly labelled simulated telemetry in Settings."
            icon={<Clock className="h-5 w-5" />}
          />
        ) : (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1a2330" />
                <XAxis dataKey="label" tick={{ fill: '#6c7a8d', fontSize: 11 }} />
                <YAxis
                  tick={{ fill: '#6c7a8d', fontSize: 11 }}
                  tickFormatter={(v) => `${v}ms`}
                  width={56}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#141b25',
                    borderColor: '#334155',
                    fontSize: '12px',
                    color: '#e6edf5',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="latency"
                  name="Avg Latency (ms)"
                  stroke="#38bdf8"
                  fill="#0c2d42"
                  fillOpacity={0.55}
                  strokeWidth={2}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Active Incidents + Active Alerts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="panel overflow-hidden">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <h2 className="text-sm font-semibold text-ink">Active Incidents</h2>
            <Link to="/incidents" className="text-xs text-accent hover:underline">
              All incidents →
            </Link>
          </div>
          {ov.activeIncidents.length === 0 ? (
            <div className="p-6 text-center text-xs text-ink-muted">No active incidents.</div>
          ) : (
            <ul className="divide-y divide-border-subtle">
              {ov.activeIncidents.map((inc) => (
                <li key={inc.id}>
                  <Link
                    to={`/incidents/${inc.id}`}
                    className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-surface-hover/60 transition-colors"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs text-accent">{inc.incidentKey}</span>
                        <SeverityBadge severity={inc.severity} />
                        <IncidentStatusBadge status={inc.status} />
                      </div>
                      <p className="truncate text-sm font-medium text-ink">{inc.title}</p>
                      <p className="mono-num text-2xs text-ink-muted">
                        Opened {formatRelativeTime(inc.openedAt)} · {inc.alertCount} linked alert(s)
                      </p>
                    </div>
                    <SourceBadge source={inc.source} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="panel overflow-hidden">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <h2 className="text-sm font-semibold text-ink">Active Alerts</h2>
            <Link to="/alerts" className="text-xs text-accent hover:underline">
              All alerts →
            </Link>
          </div>
          {ov.activeAlerts.length === 0 ? (
            <div className="p-6 text-center text-xs text-ink-muted">No active alerts firing.</div>
          ) : (
            <ul className="divide-y divide-border-subtle">
              {ov.activeAlerts.map((al) => (
                <li key={al.id} className="flex items-start justify-between gap-3 px-4 py-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <SeverityBadge severity={al.severity} />
                      <AlertStatusBadge status={al.status} />
                      <span className="rounded bg-canvas px-1.5 py-0.5 font-mono text-2xs text-ink-secondary">
                        ×{al.occurrenceCount}
                      </span>
                    </div>
                    <p className="truncate text-sm text-ink">{al.title}</p>
                    <p className="mono-num text-2xs text-ink-muted">
                      Last seen {formatRelativeTime(al.lastSeenAt)}
                    </p>
                  </div>
                  <SourceBadge source={al.source} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
