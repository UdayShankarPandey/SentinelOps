import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '../../lib/apiClient';
import { useOrg } from '../../app/OrgContext';
import { formatDateTime } from '../../lib/format';
import { DataTable, FilterBar, Pagination } from '../../components/data/DataControls';
import { EmptyState, ErrorState, PermissionDeniedState, Skeleton } from '../../components/feedback/States';
import type { AuditLogItem } from '../../types/api';

export function AuditLogsPage() {
  const { canViewAudit } = useOrg();
  const [action, setAction] = React.useState('');
  const [resourceType, setResourceType] = React.useState('');
  const [cursor, setCursor] = React.useState<string | undefined>(undefined);
  const [acc, setAcc] = React.useState<AuditLogItem[]>([]);

  React.useEffect(() => setCursor(undefined), [action, resourceType]);

  const query = useQuery({
    queryKey: ['audit-logs', action, resourceType, cursor],
    queryFn: () =>
      apiRequest<AuditLogItem[]>('/audit-logs', {
        query: { action, resourceType, cursor, limit: 30 },
      }),
    enabled: canViewAudit,
  });

  React.useEffect(() => {
    if (!query.data) return;
    if (!cursor) setAcc(query.data.data);
    else {
      setAcc((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        return [...prev, ...query.data!.data.filter((x) => !seen.has(x.id))];
      });
    }
  }, [query.data, cursor]);

  if (!canViewAudit) {
    return (
      <PermissionDeniedState message="Audit logs are restricted to organization administrators and designated auditors." />
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-ink">Audit Logs</h1>
        <p className="text-xs text-ink-secondary">
          Append-only record of sensitive security, tenancy, and operational changes. Secrets and tokens are never recorded.
        </p>
      </div>

      <FilterBar>
        <input
          type="text"
          className="input w-56"
          placeholder="Action (e.g. member.updated)"
          value={action}
          onChange={(e) => setAction(e.target.value)}
        />
        <select
          aria-label="Resource type"
          className="select"
          value={resourceType}
          onChange={(e) => setResourceType(e.target.value)}
        >
          <option value="">All resources</option>
          <option value="organization">organization</option>
          <option value="membership">membership</option>
          <option value="service">service</option>
          <option value="alertRule">alertRule</option>
          <option value="alert">alert</option>
          <option value="incident">incident</option>
          <option value="ingestionKey">ingestionKey</option>
          <option value="refreshSession">refreshSession</option>
        </select>
      </FilterBar>

      {query.isLoading && !cursor ? (
        <Skeleton className="h-64" />
      ) : query.isError ? (
        <ErrorState
          message={query.error instanceof Error ? query.error.message : 'Unable to load audit logs'}
          onRetry={() => void query.refetch()}
        />
      ) : acc.length === 0 ? (
        <EmptyState title="No audit events found" description="Sensitive operations will appear here automatically." />
      ) : (
        <div className="panel overflow-hidden">
          <DataTable
            rows={acc}
            rowKey={(l) => l.id}
            columns={[
              {
                key: 'time',
                header: 'Timestamp',
                render: (l) => <span className="mono-num text-2xs text-ink-muted whitespace-nowrap">{formatDateTime(l.createdAt)}</span>,
              },
              {
                key: 'actor',
                header: 'Actor / Role',
                render: (l) => (
                  <div className="text-xs">
                    <p className="font-medium text-ink">{l.actor?.displayName ?? 'system'}</p>
                    <p className="font-mono text-2xs text-ink-muted uppercase">{l.actorRole}</p>
                  </div>
                ),
              },
              {
                key: 'action',
                header: 'Action',
                render: (l) => <code className="font-mono text-xs text-accent">{l.action}</code>,
              },
              {
                key: 'target',
                header: 'Target',
                render: (l) => (
                  <span className="font-mono text-2xs text-ink-secondary">
                    {l.resourceType}:{l.resourceId.slice(-8)}
                  </span>
                ),
              },
              {
                key: 'req',
                header: 'Request ID',
                render: (l) => <code className="font-mono text-2xs text-ink-muted">{l.requestId.slice(0, 14)}</code>,
              },
              {
                key: 'meta',
                header: 'Metadata',
                render: (l) => (
                  <code className="block max-w-[260px] truncate font-mono text-2xs text-ink-secondary">
                    {JSON.stringify(l.metadata)}
                  </code>
                ),
              },
            ]}
          />
          <Pagination
            hasMore={Boolean(query.data?.meta?.hasMore)}
            isLoading={query.isFetching}
            count={acc.length}
            onLoadMore={() => {
              if (query.data?.meta?.nextCursor) setCursor(query.data.meta.nextCursor);
            }}
          />
        </div>
      )}
    </div>
  );
}
