import {
  Activity,
  AlertCircle,
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Clock,
  EyeOff,
  FlaskConical,
  HelpCircle,
  Info,
  PauseCircle,
  Radio,
  Search,
  ShieldAlert,
  Webhook,
  XCircle,
} from 'lucide-react';
import { clsx } from 'clsx';
import type {
  AlertStatus,
  DataSource,
  Freshness,
  IncidentStatus,
  ServiceStatus,
  Severity,
} from '../../types/api';

export function ServiceStatusBadge({ status }: { status: ServiceStatus }) {
  const cfg = {
    healthy: { label: 'Healthy', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30', Icon: CheckCircle2 },
    degraded: { label: 'Degraded', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30', Icon: AlertTriangle },
    down: { label: 'Down', cls: 'bg-red-500/15 text-red-300 border-red-500/30', Icon: XCircle },
    paused: { label: 'Paused', cls: 'bg-slate-500/15 text-slate-300 border-slate-500/30', Icon: PauseCircle },
    unknown: { label: 'Unknown', cls: 'bg-slate-500/15 text-slate-400 border-slate-500/30', Icon: HelpCircle },
  }[status] ?? { label: status, cls: 'bg-slate-500/15 text-slate-400 border-slate-500/30', Icon: HelpCircle };

  const Icon = cfg.Icon;
  return (
    <span className={clsx('inline-flex items-center gap-1 rounded border px-2 py-0.5 text-xs font-medium whitespace-nowrap', cfg.cls)}>
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      {cfg.label}
    </span>
  );
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  const cfg = {
    critical: { label: 'Critical', cls: 'bg-red-500/15 text-red-300 border-red-500/40', Icon: AlertOctagon },
    high: { label: 'High', cls: 'bg-orange-500/15 text-orange-300 border-orange-500/40', Icon: ShieldAlert },
    medium: { label: 'Medium', cls: 'bg-yellow-500/15 text-yellow-200 border-yellow-500/40', Icon: AlertTriangle },
    low: { label: 'Low', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/40', Icon: AlertCircle },
    info: { label: 'Info', cls: 'bg-slate-500/15 text-slate-300 border-slate-500/30', Icon: Info },
  }[severity] ?? { label: severity, cls: 'bg-slate-500/15 text-slate-300 border-slate-500/30', Icon: Info };

  const Icon = cfg.Icon;
  return (
    <span className={clsx('inline-flex items-center gap-1 rounded border px-2 py-0.5 text-xs font-medium uppercase tracking-wide whitespace-nowrap', cfg.cls)}>
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      {cfg.label}
    </span>
  );
}

export function IncidentStatusBadge({ status }: { status: IncidentStatus }) {
  const cfg = {
    open: { label: 'Open', cls: 'bg-red-500/15 text-red-300 border-red-500/30', Icon: AlertCircle },
    acknowledged: { label: 'Acknowledged', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30', Icon: Clock },
    investigating: { label: 'Investigating', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30', Icon: Search },
    monitoring: { label: 'Monitoring', cls: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30', Icon: Activity },
    resolved: { label: 'Resolved', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30', Icon: CheckCircle2 },
    suppressed: { label: 'Suppressed', cls: 'bg-slate-500/15 text-slate-300 border-slate-500/30', Icon: EyeOff },
  }[status];

  const Icon = cfg.Icon;
  return (
    <span className={clsx('inline-flex items-center gap-1 rounded border px-2 py-0.5 text-xs font-medium whitespace-nowrap', cfg.cls)}>
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      {cfg.label}
    </span>
  );
}

export function AlertStatusBadge({ status }: { status: AlertStatus }) {
  const cfg = {
    pending: { label: 'Pending', cls: 'bg-yellow-500/15 text-yellow-200 border-yellow-500/30', Icon: Clock },
    firing: { label: 'Firing', cls: 'bg-red-500/15 text-red-300 border-red-500/30', Icon: AlertOctagon },
    acknowledged: { label: 'Ack’d', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30', Icon: CheckCircle2 },
    resolved: { label: 'Resolved', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30', Icon: CheckCircle2 },
    suppressed: { label: 'Suppressed', cls: 'bg-slate-500/15 text-slate-300 border-slate-500/30', Icon: EyeOff },
  }[status];

  const Icon = cfg.Icon;
  return (
    <span className={clsx('inline-flex items-center gap-1 rounded border px-2 py-0.5 text-xs font-medium whitespace-nowrap', cfg.cls)}>
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      {cfg.label}
    </span>
  );
}

export function SourceBadge({ source }: { source: DataSource | 'mixed' }) {
  const cfg = {
    live: { label: 'LIVE', cls: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30', Icon: Radio },
    ingested: { label: 'INGESTED', cls: 'bg-sky-500/10 text-sky-300 border-sky-500/30', Icon: Webhook },
    simulated: { label: 'SIMULATED', cls: 'bg-violet-500/15 text-violet-300 border-violet-500/40', Icon: FlaskConical },
    mixed: { label: 'MIXED SOURCES', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/40', Icon: AlertTriangle },
  }[source];

  const Icon = cfg.Icon;
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-2xs font-medium tracking-wide whitespace-nowrap',
        cfg.cls,
      )}
      title={
        source === 'simulated'
          ? 'Synthetic demo telemetry — not live production infrastructure data.'
          : undefined
      }
    >
      <Icon className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
      {cfg.label}
    </span>
  );
}

export function FreshnessIndicator({ freshness }: { freshness: Freshness }) {
  const map: Record<Freshness, { label: string; cls: string }> = {
    fresh: { label: 'Fresh', cls: 'text-emerald-400' },
    delayed: { label: 'Delayed', cls: 'text-amber-400' },
    stale: { label: 'Stale', cls: 'text-red-400' },
    paused: { label: 'Paused', cls: 'text-slate-400' },
    never: { label: 'Awaiting check', cls: 'text-ink-muted' },
  };
  const cfg = map[freshness] ?? map.never;
  return (
    <span className={clsx('inline-flex items-center gap-1 text-xs font-medium', cfg.cls)}>
      <Clock className="h-3 w-3" aria-hidden="true" />
      {cfg.label}
    </span>
  );
}
