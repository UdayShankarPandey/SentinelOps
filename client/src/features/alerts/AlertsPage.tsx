import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { apiRequest } from '../../lib/apiClient';
import { useOrg } from '../../app/OrgContext';
import { canManageOperations } from '../../lib/permissions';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { FilterBar, Pagination } from '../../components/data/DataControls';
import { AlertGroup } from '../../components/alerts/AlertGroup';
import { ConfirmDialog, EmptyState, ErrorState, Skeleton } from '../../components/feedback/States';
import { useToast } from '../../components/feedback/ToastContext';
import type { AlertItem, AlertStatus, ServiceItem, Severity } from '../../types/api';

export function AlertsPage() {
  const { role } = useOrg();
  const canOperate = canManageOperations(role);
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [status, setStatus] = React.useState('');
  const [severity, setSeverity] = React.useState('');
  const [serviceId, setServiceId] = React.useState('');
  const [search, setSearch] = React.useState('');
  const [cursor, setCursor] = React.useState<string | undefined>(undefined);
  const [acc, setAcc] = React.useState<AlertItem[]>([]);
  const [pendingAction, setPendingAction] = React.useState<{
    alert: AlertItem;
    action: 'acknowledge' | 'resolve' | 'suppress';
  } | null>(null);

  const debouncedSearch = useDebouncedValue(search, 250);

  React.useEffect(() => {
    setCursor(undefined);
  }, [status, severity, serviceId, debouncedSearch]);

  const servicesQuery = useQuery({
    queryKey: ['services'],
    queryFn: () => apiRequest<ServiceItem[]>('/services'),
  });

  const alertsQuery = useQuery({
    queryKey: ['alerts', status, severity, serviceId, debouncedSearch, cursor],
    queryFn: () =>
      apiRequest<AlertItem[]>('/alerts', {
        query: { status, severity, serviceId, search: debouncedSearch, cursor, limit: 30 },
      }),
  });

  React.useEffect(() => {
    if (!alertsQuery.data) return;
    if (!cursor) setAcc(alertsQuery.data.data);
    else {
      setAcc((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        return [...prev, ...alertsQuery.data!.data.filter((x) => !seen.has(x.id))];
      });
    }
  }, [alertsQuery.data, cursor]);

  const actionMutation = useMutation({
    mutationFn: ({ id, action, reason }: { id: string; action: string; reason?: string }) =>
      apiRequest(`/alerts/${id}/${action}`, { method: 'POST', body: { reason } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['alerts'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      setPendingAction(null);
      pushToast({ title: 'Alert updated', variant: 'success' });
    },
    onError: (err) => {
      pushToast({ title: 'Action failed', description: err instanceof Error ? err.message : 'Error', variant: 'error' });
    },
  });

  // Group alerts by service name for clearer noise-reduced triage
  const groups = React.useMemo(() => {
    const map = new Map<string, AlertItem[]>();
    for (const a of acc) {
      const key = a.serviceName || a.serviceId;
      const list = map.get(key) ?? [];
      list.push(a);
      map.set(key, list);
    }
    return [...map.entries()];
  }, [acc]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-ink">Alerts</h1>
        <p className="text-xs text-ink-secondary">
          Fingerprinted, deduplicated signals grouped by service with occurrence counts and rationale.
        </p>
      </div>

      <FilterBar>
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-2.5 top-2 h-4 w-4 text-ink-muted" />
          <input
            type="search"
            className="input pl-8"
            placeholder="Search alert title..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select aria-label="Status filter" className="select" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {(['pending', 'firing', 'acknowledged', 'resolved', 'suppressed'] as AlertStatus[]).map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <select aria-label="Severity filter" className="select" value={severity} onChange={(e) => setSeverity(e.target.value)}>
          <option value="">All severities</option>
          {(['critical', 'high', 'medium', 'low', 'info'] as Severity[]).map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <select aria-label="Service filter" className="select" value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
          <option value="">All services</option>
          {(servicesQuery.data?.data ?? []).map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>
      </FilterBar>

      {alertsQuery.isLoading && !cursor ? (
        <Skeleton className="h-64" />
      ) : alertsQuery.isError ? (
        <ErrorState
          message={alertsQuery.error instanceof Error ? alertsQuery.error.message : 'Unable to load alerts'}
          onRetry={() => void alertsQuery.refetch()}
        />
      ) : groups.length === 0 ? (
        <EmptyState
          title="No alerts match current filters"
          description="Alerts appear here when active rules detect breaches in live, ingested, or simulated telemetry."
        />
      ) : (
        <div className="space-y-4">
          {groups.map(([groupTitle, list]) => (
            <AlertGroup
              key={groupTitle}
              groupTitle={groupTitle}
              alerts={list}
              canOperate={canOperate}
              onAction={(alert, action) => {
                if (action === 'acknowledge') {
                  actionMutation.mutate({ id: alert.id, action: 'acknowledge' });
                } else {
                  setPendingAction({ alert, action });
                }
              }}
            />
          ))}
          <div className="panel">
            <Pagination
              hasMore={Boolean(alertsQuery.data?.meta?.hasMore)}
              isLoading={alertsQuery.isFetching}
              count={acc.length}
              onLoadMore={() => {
                if (alertsQuery.data?.meta?.nextCursor) setCursor(alertsQuery.data.meta.nextCursor);
              }}
            />
          </div>
        </div>
      )}

      <ConfirmDialog
        open={pendingAction !== null}
        title={pendingAction ? `${pendingAction.action === 'suppress' ? 'Suppress' : 'Resolve'} alert?` : ''}
        description={pendingAction?.alert.title ?? ''}
        destructive={pendingAction?.action === 'suppress'}
        confirmLabel={pendingAction?.action === 'suppress' ? 'Suppress' : 'Resolve'}
        requireReason={pendingAction?.action === 'suppress'}
        isPending={actionMutation.isPending}
        onCancel={() => setPendingAction(null)}
        onConfirm={(reason) => {
          if (pendingAction) {
            actionMutation.mutate({
              id: pendingAction.alert.id,
              action: pendingAction.action,
              reason: reason || undefined,
            });
          }
        }}
      />
    </div>
  );
}
