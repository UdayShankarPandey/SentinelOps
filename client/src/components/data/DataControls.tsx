import React from 'react';
import { clsx } from 'clsx';
import { TIME_RANGES, type TimeRangeKey } from '../../lib/constants';
import { ChevronRight } from 'lucide-react';

export function MetricCard({
  label,
  value,
  sublabel,
  icon,
  tone = 'default',
  badge,
}: {
  label: string;
  value: string | number;
  sublabel?: string;
  icon?: React.ReactNode;
  tone?: 'default' | 'healthy' | 'warning' | 'danger';
  badge?: React.ReactNode;
}) {
  const accentBorder = {
    default: 'border-border',
    healthy: 'border-emerald-500/30',
    warning: 'border-amber-500/30',
    danger: 'border-red-500/40',
  }[tone];

  return (
    <div className={clsx('panel p-4', accentBorder)}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-ink-secondary">{label}</span>
        {icon && <span className="text-ink-muted">{icon}</span>}
      </div>
      <div className="mt-2 flex items-baseline justify-between gap-2">
        <span className="mono-num text-2xl font-semibold tracking-tight text-ink">{value}</span>
        {badge}
      </div>
      {sublabel && <p className="mt-1 text-xs text-ink-muted">{sublabel}</p>}
    </div>
  );
}

export function TimeRangePicker({
  value,
  onChange,
}: {
  value: TimeRangeKey;
  onChange: (key: TimeRangeKey) => void;
}) {
  return (
    <div
      className="inline-flex rounded-md border border-border-strong bg-canvas p-0.5"
      role="group"
      aria-label="Time range selector"
    >
      {TIME_RANGES.map((r) => (
        <button
          key={r.key}
          type="button"
          onClick={() => onChange(r.key)}
          className={clsx(
            'rounded px-2.5 py-1 font-mono text-xs font-medium transition-colors',
            value === r.key
              ? 'bg-surface-hover text-accent'
              : 'text-ink-secondary hover:text-ink',
          )}
        >
          {r.label}
        </button>
      ))}
    </div>
  );
}

export function FilterBar({ children }: { children: React.ReactNode }) {
  return (
    <div className="panel flex flex-wrap items-center gap-2.5 px-3.5 py-2.5">{children}</div>
  );
}

export function Pagination({
  hasMore,
  isLoading,
  count,
  onLoadMore,
}: {
  hasMore: boolean;
  isLoading?: boolean;
  count: number;
  onLoadMore: () => void;
}) {
  return (
    <div className="flex items-center justify-between border-t border-border px-4 py-2.5 text-xs text-ink-secondary">
      <span className="mono-num">{count} record(s) loaded</span>
      {hasMore ? (
        <button type="button" onClick={onLoadMore} disabled={isLoading} className="btn-secondary py-1 text-xs">
          {isLoading ? 'Loading...' : 'Load older'}
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      ) : (
        <span className="text-ink-muted">End of feed</span>
      )}
    </div>
  );
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  onRowClick,
}: {
  columns: Array<{
    key: string;
    header: string;
    className?: string;
    render: (row: T) => React.ReactNode;
  }>;
  rows: T[];
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-border bg-canvas/50 text-xs font-medium uppercase tracking-wider text-ink-muted">
            {columns.map((c) => (
              <th key={c.key} className={clsx('px-4 py-2.5', c.className)}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border-subtle">
          {rows.map((row) => (
            <tr
              key={rowKey(row)}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              className={clsx(
                'transition-colors',
                onRowClick ? 'cursor-pointer hover:bg-surface-hover/70' : 'hover:bg-surface-hover/40',
              )}
            >
              {columns.map((c) => (
                <td key={c.key} className={clsx('px-4 py-2.5 align-middle', c.className)}>
                  {c.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
