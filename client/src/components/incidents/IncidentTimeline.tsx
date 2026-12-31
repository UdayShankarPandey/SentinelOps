import {
  AlertCircle,
  ArrowRightLeft,
  Bell,
  Bot,
  CheckCircle2,
  Download,
  FileText,
  Link2,
  MessageSquare,
  RotateCcw,
  UserCheck,
} from 'lucide-react';
import { formatDateTime } from '../../lib/format';
import type { IncidentTimelineEvent } from '../../types/api';

function eventMeta(ev: IncidentTimelineEvent) {
  const p = ev.payload;
  switch (ev.eventType) {
    case 'created':
      return {
        label: 'Incident opened',
        Icon: AlertCircle,
        detail: String(p.rationale ?? p.title ?? `Opened as ${String(p.severity ?? '')}`),
      };
    case 'status_changed':
      return {
        label: `Status: ${String(p.from ?? '?')} → ${String(p.to ?? '?')}`,
        Icon: ArrowRightLeft,
        detail: p.reason ? String(p.reason) : null,
      };
    case 'resolved':
      return {
        label: 'Incident resolved',
        Icon: CheckCircle2,
        detail: p.resolutionSummary ? String(p.resolutionSummary) : null,
      };
    case 'reopened':
      return {
        label: 'Incident reopened',
        Icon: RotateCcw,
        detail: p.reason ? `Reason: ${String(p.reason)}` : null,
      };
    case 'assigned':
      return {
        label: `Assigned to ${String(p.assigneeName ?? 'Unassigned')}`,
        Icon: UserCheck,
        detail: null,
      };
    case 'comment':
      return {
        label: 'Investigation note',
        Icon: MessageSquare,
        detail: String(p.message ?? ''),
      };
    case 'alert_linked':
      return {
        label: `Alert correlated: ${String(p.alertTitle ?? 'Alert')}`,
        Icon: Link2,
        detail: Array.isArray(p.reasons) ? (p.reasons as string[]).join(' · ') : null,
      };
    case 'notification_sent':
      return {
        label: `Notifications dispatched (${String(p.recipientsCount ?? 0)})`,
        Icon: Bell,
        detail: `Email status: ${String(p.emailStatus ?? 'skipped')}`,
      };
    case 'notification_failed':
      return {
        label: 'Notification delivery failed (incident persisted)',
        Icon: Bell,
        detail: p.error ? String(p.error) : null,
      };
    case 'postmortem_updated':
      return {
        label: `Postmortem updated (${String(p.postmortemStatus ?? '')})`,
        Icon: FileText,
        detail: null,
      };
    case 'exported':
      return {
        label: `Report exported (${String(p.format ?? 'markdown')})`,
        Icon: Download,
        detail: null,
      };
    default:
      return {
        label: ev.eventType.replace(/_/g, ' '),
        Icon: Bot,
        detail: Object.keys(p).length > 0 ? JSON.stringify(p) : null,
      };
  }
}

export function IncidentTimeline({ events }: { events: IncidentTimelineEvent[] }) {
  if (events.length === 0) {
    return <p className="text-xs text-ink-muted">No timeline events recorded.</p>;
  }

  return (
    <ol className="relative space-y-4 border-l border-border-strong pl-5">
      {events.map((ev) => {
        const { label, Icon, detail } = eventMeta(ev);
        return (
          <li key={ev.id} className="relative">
            <span className="absolute -left-[29px] top-0.5 flex h-5 w-5 items-center justify-center rounded-full border border-border-strong bg-surface-elevated text-ink-secondary">
              <Icon className="h-3 w-3" aria-hidden="true" />
            </span>
            <div className="rounded-md border border-border-subtle bg-canvas/50 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-ink">{label}</p>
                <span className="mono-num text-2xs text-ink-muted">
                  {formatDateTime(ev.createdAt)}
                </span>
              </div>
              <p className="mt-0.5 text-2xs text-ink-muted">
                Actor: {ev.actor?.displayName ?? ev.actorType}
              </p>
              {detail && (
                <p className="mt-1.5 text-xs text-ink-secondary whitespace-pre-wrap">{detail}</p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
