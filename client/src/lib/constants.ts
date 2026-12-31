export const TIME_RANGES = [
  { key: '15m', label: '15m', ms: 15 * 60_000 },
  { key: '1h', label: '1h', ms: 60 * 60_000 },
  { key: '6h', label: '6h', ms: 6 * 60 * 60_000 },
  { key: '24h', label: '24h', ms: 24 * 60 * 60_000 },
  { key: '7d', label: '7d', ms: 7 * 24 * 60 * 60_000 },
  { key: '30d', label: '30d', ms: 30 * 24 * 60 * 60_000 },
] as const;

export type TimeRangeKey = (typeof TIME_RANGES)[number]['key'];

export const OPERATOR_LABELS: Record<string, string> = {
  gt: '>',
  gte: '>=',
  lt: '<',
  lte: '<=',
  eq: '==',
  neq: '!=',
};

export const DETECTION_METHOD_LABELS: Record<string, string> = {
  static_threshold: 'Static Threshold',
  rolling_baseline: 'Rolling Baseline',
  multi_signal: 'Multi-Signal',
};
