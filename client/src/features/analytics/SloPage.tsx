import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '../../lib/apiClient';
import { useTimeRange } from '../../hooks/useTimeRange';
import { formatPercent } from '../../lib/format';
import { DataTable, TimeRangePicker } from '../../components/data/DataControls';
import { SourceBadge } from '../../components/status/Badges';
import { EmptyState, ErrorState, Skeleton } from '../../components/feedback/States';
import type { ReliabilityResponse } from '../../types/api';

export function SloPage() {
  const range = useTimeRange('7d');
  const query = useQuery({
    queryKey: ['reliability', 'slo', range.rangeKey],
    queryFn: () =>
      apiRequest<ReliabilityResponse>('/analytics/reliability', {
        query: { from: range.from, to: range.to },
      }),
  });

  if (query.isLoading) return <Skeleton className="h-72" />;
  if (query.isError) {
    return (
      <ErrorState
        message={query.error instanceof Error ? query.error.message : 'Unable to load SLO data'}
        onRetry={() => void query.refetch()}
      />
    );
  }

  const rows = query.data!.data.perServiceSlo;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">SLA / SLO &amp; Error Budgets</h1>
          <p className="text-xs text-ink-secondary">
            Per-service objective tracking with maintenance window exclusions documented.
          </p>
        </div>
        <TimeRangePicker value={range.rangeKey} onChange={range.setRangeKey} />
      </div>

      {rows.length === 0 ? (
        <EmptyState title="No services configured" description="Register services with SLO targets to track compliance and error budgets." />
      ) : (
        <div className="panel overflow-hidden">
          <DataTable
            rows={rows}
            rowKey={(r) => r.serviceId}
            columns={[
              {
                key: 'service',
                header: 'Service',
                render: (r) => (
                  <div className="flex items-center gap-2">
                    <Link to={`/services/${r.serviceId}`} className="font-medium text-ink hover:text-accent">
                      {r.serviceName}
                    </Link>
                    <SourceBadge source={r.isSimulated ? 'simulated' : 'live'} />
                  </div>
                ),
              },
              {
                key: 'target',
                header: 'SLO Target',
                render: (r) => <span className="mono-num text-xs">{r.sloTargetPercent}%</span>,
              },
              {
                key: 'avail',
                header: 'Availability',
                render: (r) => (
                  <span
                    className={`mono-num text-xs font-medium ${
                      r.availabilityPercent === null
                        ? 'text-ink-muted'
                        : r.availabilityPercent >= r.sloTargetPercent
                          ? 'text-emerald-300'
                          : 'text-red-300'
                    }`}
                  >
                    {formatPercent(r.availabilityPercent, 3)}
                  </span>
                ),
              },
              {
                key: 'sla',
                header: 'SLA Compliance',
                render: (r) => <span className="mono-num text-xs">{formatPercent(r.slaCompliancePercent, 2)}</span>,
              },
              {
                key: 'budget',
                header: 'Error Budget Remaining',
                render: (r) => (
                  <div className="w-40 space-y-1">
                    <div className="flex justify-between text-2xs mono-num">
                      <span>{formatPercent(r.errorBudget.remainingBudgetPercent, 1)}</span>
                      <span className="text-ink-muted">{r.errorBudget.burnRate}× burn</span>
                    </div>
                    <div className="h-1.5 w-full rounded bg-canvas overflow-hidden">
                      <div
                        className={`h-full ${
                          r.errorBudget.exhausted
                            ? 'bg-red-500'
                            : r.errorBudget.remainingBudgetPercent < 30
                              ? 'bg-amber-500'
                              : 'bg-emerald-500'
                        }`}
                        style={{ width: `${Math.min(100, Math.max(0, r.errorBudget.remainingBudgetPercent))}%` }}
                      />
                    </div>
                  </div>
                ),
              },
              {
                key: 'checks',
                header: 'Checks',
                render: (r) => <span className="mono-num text-xs text-ink-muted">{r.totalEligibleChecks}</span>,
              },
            ]}
          />
        </div>
      )}
    </div>
  );
}
