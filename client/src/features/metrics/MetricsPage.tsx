import React from 'react';
import { useQuery } from '@tanstack/react-query';
import {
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
import { formatShortTime } from '../../lib/format';
import { FilterBar, TimeRangePicker } from '../../components/data/DataControls';
import { SourceBadge } from '../../components/status/Badges';
import { EmptyState, ErrorState, Skeleton } from '../../components/feedback/States';
import type {
  MetricCatalogueItem,
  MetricName,
  MetricsQueryResponse,
  ServiceItem,
} from '../../types/api';

export function MetricsPage() {
  const range = useTimeRange('24h');
  const [serviceId, setServiceId] = React.useState('');
  const [metricName, setMetricName] = React.useState<MetricName>('http_latency_ms');
  const [source, setSource] = React.useState<'all' | 'live' | 'ingested' | 'simulated'>('all');

  const catalogueQuery = useQuery({
    queryKey: ['metrics', 'catalogue'],
    queryFn: () => apiRequest<MetricCatalogueItem[]>('/metrics/catalogue'),
  });

  const servicesQuery = useQuery({
    queryKey: ['services'],
    queryFn: () => apiRequest<ServiceItem[]>('/services'),
  });

  const query = useQuery({
    queryKey: ['metrics', 'explore', serviceId, metricName, source, range.rangeKey],
    queryFn: () =>
      apiRequest<MetricsQueryResponse>('/metrics/query', {
        query: {
          serviceId: serviceId || undefined,
          metricName,
          source,
          from: range.from,
          to: range.to,
          limit: 400,
        },
      }),
  });

  const catalogue = catalogueQuery.data?.data ?? [];
  const activeMeta = catalogue.find((c) => c.name === metricName);
  const res = query.data?.data;

  const chartData = (res?.samples ?? []).map((s) => ({
    label: formatShortTime(s.timestamp),
    value: s.value,
    source: s.source,
  }));

  const badgeSource =
    !res || res.sourcesPresent.length === 0
      ? null
      : res.sourcesPresent.length > 1
        ? 'mixed'
        : res.sourcesPresent[0];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Metrics Explorer</h1>
          <p className="text-xs text-ink-secondary">
            Query worker-derived and ingested time-series with explicit source provenance.
          </p>
        </div>
        <TimeRangePicker value={range.rangeKey} onChange={range.setRangeKey} />
      </div>

      <FilterBar>
        <select
          aria-label="Metric selector"
          className="select"
          value={metricName}
          onChange={(e) => setMetricName(e.target.value as MetricName)}
        >
          {catalogue.map((m) => (
            <option key={m.name} value={m.name}>
              {m.label} ({m.name})
            </option>
          ))}
        </select>

        <select
          aria-label="Service filter"
          className="select"
          value={serviceId}
          onChange={(e) => setServiceId(e.target.value)}
        >
          <option value="">All services</option>
          {(servicesQuery.data?.data ?? []).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>

        <select
          aria-label="Telemetry source filter"
          className="select"
          value={source}
          onChange={(e) => setSource(e.target.value as typeof source)}
        >
          <option value="all">All sources</option>
          <option value="live">Live worker checks only</option>
          <option value="ingested">Agent ingested only</option>
          <option value="simulated">Simulated demo only</option>
        </select>

        {badgeSource && <SourceBadge source={badgeSource} />}
      </FilterBar>

      {activeMeta && (
        <div className="flex items-start gap-2 rounded-md border border-border bg-surface-elevated px-3.5 py-2.5 text-xs text-ink-secondary">
          <Info className="h-4 w-4 shrink-0 text-accent mt-0.5" aria-hidden="true" />
          <div>
            <span className="font-medium text-ink">{activeMeta.label}</span> ({activeMeta.unit}):{' '}
            {activeMeta.description}{' '}
            <span className="text-ink-muted">Caveat: {activeMeta.caveat}</span>
          </div>
        </div>
      )}

      {query.isLoading ? (
        <Skeleton className="h-80" />
      ) : query.isError ? (
        <ErrorState
          message={query.error instanceof Error ? query.error.message : 'Unable to query metrics'}
          onRetry={() => void query.refetch()}
        />
      ) : chartData.length === 0 ? (
        <EmptyState
          title="No samples matched your filters"
          description="Try widening the time window or changing the telemetry source filter."
        />
      ) : (
        <div className="panel p-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-ink-muted">
            <span>{res?.count ?? 0} samples returned</span>
            <span className="mono-num">
              Latest: {res?.latestTimestamp ? new Date(res.latestTimestamp).toLocaleString() : '—'}
            </span>
          </div>
          <div className="h-80 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1a2330" />
                <XAxis dataKey="label" tick={{ fill: '#6c7a8d', fontSize: 11 }} />
                <YAxis tick={{ fill: '#6c7a8d', fontSize: 11 }} width={56} />
                <Tooltip
                  contentStyle={{ backgroundColor: '#141b25', borderColor: '#334155', fontSize: '12px' }}
                />
                <Line
                  type="monotone"
                  dataKey="value"
                  name={`${activeMeta?.label ?? metricName} (${activeMeta?.unit ?? ''})`}
                  stroke="#38bdf8"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  );
}
