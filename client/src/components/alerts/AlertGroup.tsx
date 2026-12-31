import { Link } from 'react-router-dom';
import { Layers } from 'lucide-react';
import { AlertStatusBadge, SeverityBadge, SourceBadge } from '../status/Badges';
import { formatRelativeTime } from '../../lib/format';
import type { AlertItem } from '../../types/api';

export function AlertGroup({
  groupTitle,
  alerts,
  canOperate,
  onAction,
}: {
  groupTitle: string;
  alerts: AlertItem[];
  canOperate: boolean;
  onAction: (alert: AlertItem, action: 'acknowledge' | 'resolve' | 'suppress') => void;
}) {
  return (
    <div className="panel overflow-hidden">
      <div className="flex items-center justify-between border-b border-border bg-canvas/50 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-accent" aria-hidden="true" />
          <h3 className="text-xs font-semibold text-ink">{groupTitle}</h3>
          <span className="rounded bg-surface-elevated px-1.5 py-0.5 font-mono text-2xs text-ink-secondary">
            {alerts.length}
          </span>
        </div>
      </div>
      <div className="divide-y divide-border-subtle">
        {alerts.map((alert) => (
          <div key={alert.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <SeverityBadge severity={alert.severity} />
                <AlertStatusBadge status={alert.status} />
                <SourceBadge source={alert.source} />
                <span className="rounded border border-border bg-canvas px-1.5 py-0.5 font-mono text-2xs text-ink-secondary">
                  ×{alert.occurrenceCount}
                </span>
              </div>
              <p className="text-sm font-medium text-ink">{alert.title}</p>
              <p className="text-xs text-ink-secondary">{alert.explanation.summary}</p>
              <p className="mono-num text-2xs text-ink-muted">
                First seen {formatRelativeTime(alert.firstSeenAt)} · Last seen{' '}
                {formatRelativeTime(alert.lastSeenAt)} · Metric: {alert.metric} (observed{' '}
                {alert.observedValue})
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {alert.incidentId && (
                <Link to={`/incidents/${alert.incidentId}`} className="btn-ghost text-xs">
                  View Incident
                </Link>
              )}
              {alert.isActive && (
                <>
                  <button
                    type="button"
                    disabled={!canOperate || alert.status === 'acknowledged'}
                    onClick={() => onAction(alert, 'acknowledge')}
                    className="btn-secondary py-1 text-xs"
                  >
                    Ack
                  </button>
                  <button
                    type="button"
                    disabled={!canOperate}
                    onClick={() => onAction(alert, 'resolve')}
                    className="btn-secondary py-1 text-xs"
                  >
                    Resolve
                  </button>
                  <button
                    type="button"
                    disabled={!canOperate}
                    onClick={() => onAction(alert, 'suppress')}
                    className="btn-ghost py-1 text-xs"
                  >
                    Suppress
                  </button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
