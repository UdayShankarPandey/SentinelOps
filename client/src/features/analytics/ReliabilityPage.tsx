import React from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Info } from 'lucide-react';
import { apiRequest } from '../../lib/apiClient';
import { useTimeRange } from '../../hooks/useTimeRange';
import { formatPercent, formatShortTime } from '../../lib/format';
import { FilterBar, MetricCard, TimeRangePicker } from '../../components/data/DataControls';
import { SourceBadge } from '../../components/status/Badges';
import { ErrorState, Skeleton } from '../../components/feedback/States';
import type { ReliabilityResponse } from '../../types/api';

export function ReliabilityPage() {
  const range = useTimeRange('7d');
  const [source, setSource] = React.useState<'all' | 'live' | 'simulated'>('all');

  const query = useQuery({
    queryKey: ['reliability', range.rangeKey, source],
    queryFn: () =>
      apiRequest<ReliabilityResponse>('/analytics/reliability', {
        query: { from: range.from, to: range.to, source },
      }),
  });

  if (query.isLoading) return <Skeleton className="h-96" />;
  if (query.isError) {
    return (
      <ErrorState
        message={query.error instanceof Error ? query.error.message : 'Unable to load analytics'}
        onRetry={() => void query.refetch()}
      />
    );
  }

  const r = query.data!.data;
  const trendData = r.trend.map((pt) => ({
    label: formatShortTime(pt.timestamp),
    availability: pt.availabilityPercent ?? 0,
    incidents: pt.incidentCount,
  }));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Reliability Analytics</h1>
          <p className="text-xs text-ink-secondary">
            Deterministic MTTA, MTTR, availability, SLA compliance, and error-budget calculations.
          </p>
        </div>
        <TimeRangePicker value={range.rangeKey} onChange={range.setRangeKey} />
      </div>

      <FilterBar>
        <select
          aria-label="Source filter"
          className="select"
          value={source}
          onChange={(e) => setSource(e.target.value as typeof source)}
        >
          <option value="all">All sources</option>
          <option value="live">Live checks only</option>
          <option value="simulated">Simulated demo only</option>
        </select>
        {r.sourcesPresent.length > 0 && (
          <SourceBadge source={r.sourcesPresent.length > 1 ? 'mixed' : r.sourcesPresent[0]} />
        )}
        <span className="text-xs text-ink-muted ml-auto mono-num">
          Population: {r.population.totalIncidents} incident(s) · {r.totalEligibleChecks} eligible check(s)
        </span>
      </FilterBar>

      {/* Caveats */}
      <div className="panel-elevated p-3.5 space-y-1">
        {r.caveats.map((c, idx) => (
          <p key={idx} className="flex items-start gap-2 text-xs text-ink-secondary">
            <Info className="h-3.5 w-3.5 shrink-0 text-accent mt-0.5" />
            <span>{c}</span>
          </p>
        ))}
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          label="MTTA (Mean Time to Acknowledge)"
          value={r.mtta.valueMinutes !== null ? `${r.mtta.valueMinutes}m` : '—'}
          sublabel={`${r.mtta.sampleCount} included · ${r.mtta.excludedCount} excluded`}
        />
        <MetricCard
          label="MTTR (Mean Time to Resolve)"
          value={r.mttr.valueMinutes !== null ? `${r.mttr.valueMinutes}m` : '—'}
          sublabel={`${r.mttr.sampleCount} resolved · ${r.mttr.excludedCount} excluded`}
        />
        <MetricCard
          label="Availability"
          value={formatPercent(r.availabilityPercent, 3)}
          sublabel={`${r.excludedMaintenanceChecks} maintenance check(s) excluded`}
          tone={r.availabilityPercent !== null && r.availabilityPercent < r.errorBudget.sloTargetPercent ? 'warning' : 'healthy'}
        />
        <MetricCard
          label="Error Budget Remaining"
          value={formatPercent(r.errorBudget.remainingBudgetPercent, 1)}
          sublabel={`Burn rate: ${r.errorBudget.burnRate}× (SLO ${r.errorBudget.sloTargetPercent}%)`}
          tone={r.errorBudget.exhausted ? 'danger' : r.errorBudget.remainingBudgetPercent < 30 ? 'warning' : 'healthy'}
        />
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="panel p-4 space-y-3">
          <h2 className="text-sm font-semibold text-ink">Availability Trend (%)</h2>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={trendData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1a2330" />
                <XAxis dataKey="label" tick={{ fill: '#6c7a8d', fontSize: 11 }} />
                <YAxis domain={[0, 100]} tick={{ fill: '#6c7a8d', fontSize: 11 }} tickFormatter={(v) => `${v}%`} width={48} />
                <Tooltip contentStyle={{ backgroundColor: '#141b25', borderColor: '#334155', fontSize: '12px' }} />
                <Line type="monotone" dataKey="availability" name="Availability %" stroke="#22c55e" strokeWidth={2} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="panel p-4 space-y-3">
          <h2 className="text-sm font-semibold text-ink">Incident Volume</h2>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={trendData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1a2330" />
                <XAxis dataKey="label" tick={{ fill: '#6c7a8d', fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fill: '#6c7a8d', fontSize: 11 }} width={36} />
                <Tooltip contentStyle={{ backgroundColor: '#141b25', borderColor: '#334155', fontSize: '12px' }} />
                <Bar dataKey="incidents" name="Incidents" fill="#f97316" radius={[3, 3, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Formula Definitions */}
      <div className="panel p-4 space-y-2 text-xs text-ink-secondary">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
          Metric Definitions
        </h3>
        <p><strong className="text-ink">MTTA:</strong> {r.mtta.definition}</p>
        <p><strong className="text-ink">MTTR:</strong> {r.mttr.definition}</p>
        <p><strong className="text-ink">Availability:</strong> {r.definitions?.availability ?? 'Successful eligible checks / total eligible checks × 100.'}</p>
        <p><strong className="text-ink">SLA Compliance:</strong> {r.definitions?.slaCompliance ?? 'Compliant windows / eligible windows × 100.'}</p>
      </div>
    </div>
  );
}
