import React from 'react';
import { Lock } from 'lucide-react';
import { ConfirmDialog } from '../feedback/States';
import { IncidentStatusBadge } from '../status/Badges';
import type { IncidentDetailResponse, Role } from '../../types/api';

const ACTION_LABELS: Record<string, string> = {
  acknowledged: 'Acknowledge',
  investigating: 'Start Investigation',
  monitoring: 'Move to Monitoring',
  resolved: 'Resolve Incident',
  reopened: 'Reopen Incident',
  suppressed: 'Suppress',
};

export function IncidentActionPanel({
  incident,
  role,
  canOperate,
  isPending,
  onTransition,
}: {
  incident: IncidentDetailResponse;
  role: Role | null;
  canOperate: boolean;
  isPending: boolean;
  onTransition: (target: string, reason?: string) => void;
}) {
  const [confirmTarget, setConfirmTarget] = React.useState<string | null>(null);

  const handleClick = (target: string) => {
    if (target === 'resolved' || target === 'reopened' || target === 'suppressed') {
      setConfirmTarget(target);
      return;
    }
    onTransition(target);
  };

  const canSuppress = role === 'admin' || role === 'sre';

  return (
    <div className="panel p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Lifecycle State
          </span>
          <IncidentStatusBadge status={incident.status} />
          {incident.reopenCount > 0 && (
            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-2xs text-amber-300">
              Reopened ×{incident.reopenCount}
            </span>
          )}
        </div>
        {!canOperate && (
          <span className="inline-flex items-center gap-1 text-2xs text-ink-muted">
            <Lock className="h-3 w-3" aria-hidden="true" />
            {role === 'developer'
              ? 'Assign to yourself via SRE/Admin to transition'
              : 'Read-only access'}
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {incident.allowedNextTransitions.map((target) => {
          const disabled =
            !canOperate || isPending || (target === 'suppressed' && !canSuppress);
          const isPrimary = target === 'acknowledged' || target === 'investigating';
          const isDanger = target === 'suppressed' || target === 'reopened';
          return (
            <button
              key={target}
              type="button"
              disabled={disabled}
              onClick={() => handleClick(target)}
              className={
                isDanger
                  ? 'btn-danger'
                  : target === 'resolved'
                    ? 'btn border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                    : isPrimary
                      ? 'btn-primary'
                      : 'btn-secondary'
              }
            >
              {ACTION_LABELS[target] ?? target}
            </button>
          );
        })}
      </div>

      <ConfirmDialog
        open={confirmTarget !== null}
        title={confirmTarget ? `${ACTION_LABELS[confirmTarget] ?? confirmTarget}?` : ''}
        description={
          confirmTarget === 'resolved'
            ? 'Confirm service impact has ended. Optionally record a resolution summary below.'
            : confirmTarget === 'reopened'
              ? 'Reopening transitions the incident back to Open and increments reopenCount.'
              : 'Suppressing hides this incident from active triage. Provide justification.'
        }
        confirmLabel={confirmTarget ? ACTION_LABELS[confirmTarget] : 'Confirm'}
        destructive={confirmTarget === 'suppressed' || confirmTarget === 'reopened'}
        requireReason={confirmTarget === 'reopened' || confirmTarget === 'suppressed'}
        reasonLabel={
          confirmTarget === 'resolved' ? 'Resolution summary' : 'Reason (required)'
        }
        isPending={isPending}
        onCancel={() => setConfirmTarget(null)}
        onConfirm={(reason) => {
          if (confirmTarget) {
            onTransition(confirmTarget, reason);
            setConfirmTarget(null);
          }
        }}
      />
    </div>
  );
}
