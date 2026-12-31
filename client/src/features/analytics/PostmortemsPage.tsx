import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { FileText } from 'lucide-react';
import { apiRequest } from '../../lib/apiClient';
import { formatDateTime } from '../../lib/format';
import { DataTable } from '../../components/data/DataControls';
import { SeverityBadge, SourceBadge } from '../../components/status/Badges';
import { EmptyState, ErrorState, Skeleton } from '../../components/feedback/States';
import type { PostmortemSummaryItem } from '../../types/api';

export function PostmortemsPage() {
  const query = useQuery({
    queryKey: ['postmortems'],
    queryFn: () => apiRequest<PostmortemSummaryItem[]>('/analytics/postmortems'),
  });

  if (query.isLoading) return <Skeleton className="h-64" />;
  if (query.isError) {
    return (
      <ErrorState
        message={query.error instanceof Error ? query.error.message : 'Unable to load postmortems'}
        onRetry={() => void query.refetch()}
      />
    );
  }

  const rows = query.data!.data;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-ink">Postmortems</h1>
        <p className="text-xs text-ink-secondary">
          Blameless incident reviews, root-cause records, and corrective action tracking.
        </p>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          title="No postmortems yet"
          description="Resolve an incident or start a postmortem draft inside any incident detail screen."
          icon={<FileText className="h-5 w-5" />}
        />
      ) : (
        <div className="panel overflow-hidden">
          <DataTable
            rows={rows}
            rowKey={(p) => p.id}
            columns={[
              {
                key: 'inc',
                header: 'Incident',
                render: (p) => (
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <Link to={`/incidents/${p.id}`} className="font-mono text-xs text-accent hover:underline">
                        {p.incidentKey}
                      </Link>
                      <SourceBadge source={p.source} />
                    </div>
                    <p className="text-sm font-medium text-ink">{p.title}</p>
                  </div>
                ),
              },
              {
                key: 'severity',
                header: 'Severity',
                render: (p) => <SeverityBadge severity={p.severity} />,
              },
              {
                key: 'status',
                header: 'Postmortem',
                render: (p) => (
                  <span className="rounded border border-border bg-canvas px-2 py-0.5 font-mono text-2xs uppercase text-ink-secondary">
                    {p.postmortemStatus.replace('_', ' ')}
                  </span>
                ),
              },
              {
                key: 'actions',
                header: 'Action Items',
                render: (p) => (
                  <span className="mono-num text-xs text-ink-secondary">
                    {p.openActionItemsCount} open / {p.actionItemsCount} total
                  </span>
                ),
              },
              {
                key: 'resolved',
                header: 'Resolved',
                render: (p) => (
                  <span className="mono-num text-xs text-ink-muted">
                    {formatDateTime(p.resolvedAt)}
                  </span>
                ),
              },
            ]}
          />
        </div>
      )}
    </div>
  );
}
