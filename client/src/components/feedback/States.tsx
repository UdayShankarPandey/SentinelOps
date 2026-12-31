import React from 'react';
import { AlertTriangle, Clock, Inbox, Lock, RefreshCw, X } from 'lucide-react';

export function Skeleton({ className = 'h-4 w-full' }: { className?: string }) {
  return <div className={`animate-pulse rounded bg-surface-hover ${className}`} aria-hidden="true" />;
}

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
  icon?: React.ReactNode;
}) {
  return (
    <div className="panel flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="mb-3 rounded-full border border-border bg-surface-elevated p-3 text-ink-muted">
        {icon ?? <Inbox className="h-5 w-5" aria-hidden="true" />}
      </div>
      <h3 className="text-sm font-semibold text-ink">{title}</h3>
      <p className="mt-1 max-w-md text-xs text-ink-secondary">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({
  title = 'Unable to load data',
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="panel flex flex-col items-center justify-center border-red-500/30 bg-red-500/5 px-6 py-10 text-center"
    >
      <AlertTriangle className="mb-2 h-6 w-6 text-red-400" aria-hidden="true" />
      <h3 className="text-sm font-semibold text-red-200">{title}</h3>
      <p className="mt-1 max-w-md text-xs text-red-200/80">{message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="btn-secondary mt-4">
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Retry
        </button>
      )}
    </div>
  );
}

export function PermissionDeniedState({
  message = 'Your current organization role does not have permission to view or perform this action.',
}: {
  message?: string;
}) {
  return (
    <div className="panel flex flex-col items-center justify-center border-amber-500/30 bg-amber-500/5 px-6 py-12 text-center">
      <Lock className="mb-2 h-6 w-6 text-amber-400" aria-hidden="true" />
      <h3 className="text-sm font-semibold text-ink">Permission restricted</h3>
      <p className="mt-1 max-w-md text-xs text-ink-secondary">{message}</p>
    </div>
  );
}

export function StaleDataBanner({ lastUpdated }: { lastUpdated: string | null }) {
  return (
    <div className="flex items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
      <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>
        Telemetry may be stale or delayed
        {lastUpdated ? ` (last sample: ${new Date(lastUpdated).toLocaleString()})` : ''}.
      </span>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  destructive = false,
  requireReason = false,
  reasonLabel = 'Reason',
  isPending = false,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  destructive?: boolean;
  requireReason?: boolean;
  reasonLabel?: string;
  isPending?: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = React.useState('');

  React.useEffect(() => {
    if (!open) setReason('');
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="w-full max-w-md rounded-lg border border-border-strong bg-surface-elevated p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <h2 id="confirm-dialog-title" className="text-base font-semibold text-ink">
            {title}
          </h2>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close dialog"
            className="rounded p-1 text-ink-muted hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-2 text-sm text-ink-secondary">{description}</p>
        {requireReason && (
          <div className="mt-4">
            <label htmlFor="confirm-reason" className="label mb-1">
              {reasonLabel} <span className="text-red-400">*</span>
            </label>
            <textarea
              id="confirm-reason"
              rows={3}
              className="input"
              placeholder="Document why this action is being taken..."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="btn-secondary" disabled={isPending}>
            Cancel
          </button>
          <button
            type="button"
            disabled={isPending || (requireReason && !reason.trim())}
            onClick={() => onConfirm(reason.trim())}
            className={destructive ? 'btn-danger' : 'btn-primary'}
          >
            {isPending ? 'Working...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
