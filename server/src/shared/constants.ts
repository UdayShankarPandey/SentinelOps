export const ROLES = ['admin', 'sre', 'developer', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_RANK: Record<Role, number> = {
  viewer: 1,
  developer: 2,
  sre: 3,
  admin: 4,
};

export const MEMBERSHIP_STATUSES = ['active', 'invited', 'suspended', 'removed'] as const;
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];

export const ENVIRONMENTS = ['production', 'staging', 'development', 'demo'] as const;
export type ServiceEnvironment = (typeof ENVIRONMENTS)[number];

export const SERVICE_STATUSES = ['healthy', 'degraded', 'down', 'unknown', 'paused'] as const;
export type ServiceStatus = (typeof SERVICE_STATUSES)[number];

export const HEALTH_CHECK_STATUSES = ['up', 'degraded', 'down'] as const;
export type HealthCheckStatus = (typeof HEALTH_CHECK_STATUSES)[number];

export const DATA_SOURCES = ['live', 'ingested', 'simulated'] as const;
export type DataSource = (typeof DATA_SOURCES)[number];

export const RELATIONSHIP_TYPES = [
  'calls',
  'depends_on',
  'async_event',
  'reads_from',
  'writes_to',
] as const;
export type RelationshipType = (typeof RELATIONSHIP_TYPES)[number];

export const METRIC_CATALOGUE = [
  {
    name: 'availability_check',
    unit: 'bool',
    label: 'Availability Check',
    description: 'Whether the configured HTTP health endpoint passed (1 = up, 0 = down).',
    caveat: 'Derived from scheduled worker health-check outcomes.',
  },
  {
    name: 'http_latency_ms',
    unit: 'ms',
    label: 'HTTP Latency',
    description: 'Elapsed request duration in milliseconds from request dispatch to response end.',
    caveat: 'Measured by monitoring worker; includes DNS/TLS/body read within timeout.',
  },
  {
    name: 'http_status_code',
    unit: 'code',
    label: 'HTTP Status Code',
    description: 'Returned HTTP response status code.',
    caveat: 'Recorded only when an HTTP response is received.',
  },
  {
    name: 'error_rate',
    unit: 'ratio',
    label: 'Error Rate',
    description: 'Failed requests divided by total requests in the evaluation window (0–1).',
    caveat: 'Requires a defined denominator and window; worker-derived or ingested.',
  },
  {
    name: 'cpu_percent',
    unit: 'percent',
    label: 'CPU Utilization',
    description: 'Service CPU utilization percentage (0–100).',
    caveat: 'Only available via authenticated agent ingestion or clearly labelled simulated demo data.',
  },
  {
    name: 'memory_percent',
    unit: 'percent',
    label: 'Memory Utilization',
    description: 'Service memory utilization percentage (0–100).',
    caveat: 'Only available via authenticated agent ingestion or clearly labelled simulated demo data.',
  },
  {
    name: 'request_rate',
    unit: 'rps',
    label: 'Request Rate',
    description: 'Requests processed per second.',
    caveat: 'Requires application instrumentation/ingestion integration or simulated demo data.',
  },
] as const;

export type MetricName = (typeof METRIC_CATALOGUE)[number]['name'];
export const METRIC_NAMES = METRIC_CATALOGUE.map((m) => m.name) as [MetricName, ...MetricName[]];

export const METRIC_UNIT_MAP: Record<MetricName, string> = METRIC_CATALOGUE.reduce(
  (acc, item) => {
    acc[item.name] = item.unit;
    return acc;
  },
  {} as Record<MetricName, string>,
);

export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const;
export type Severity = (typeof SEVERITIES)[number];

export const INCIDENT_SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
export type IncidentSeverity = (typeof INCIDENT_SEVERITIES)[number];

export const SEVERITY_RANK: Record<Severity, number> = {
  info: 1,
  low: 2,
  medium: 3,
  high: 4,
  critical: 5,
};

export const DETECTION_METHODS = ['static_threshold', 'rolling_baseline', 'multi_signal'] as const;
export type DetectionMethod = (typeof DETECTION_METHODS)[number];

export const COMPARISON_OPERATORS = ['gt', 'gte', 'lt', 'lte', 'eq', 'neq'] as const;
export type ComparisonOperator = (typeof COMPARISON_OPERATORS)[number];

export const ALERT_STATUSES = [
  'pending',
  'firing',
  'acknowledged',
  'resolved',
  'suppressed',
] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];

export const ACTIVE_ALERT_STATUSES: AlertStatus[] = ['pending', 'firing', 'acknowledged'];

export const INCIDENT_STATUSES = [
  'open',
  'acknowledged',
  'investigating',
  'monitoring',
  'resolved',
  'suppressed',
] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

export const INCIDENT_TRANSITION_TARGETS = [
  'acknowledged',
  'investigating',
  'monitoring',
  'resolved',
  'suppressed',
  'reopened',
  'open',
] as const;
export type IncidentTransitionTarget = (typeof INCIDENT_TRANSITION_TARGETS)[number];

/**
 * Explicit Incident State Machine (Blueprint Section 09).
 * "reopened" transitions back to "open" while incrementing reopenCount and requiring a reason.
 */
export const INCIDENT_ALLOWED_TRANSITIONS: Record<IncidentStatus, IncidentTransitionTarget[]> = {
  open: ['acknowledged', 'resolved', 'suppressed'],
  acknowledged: ['investigating', 'resolved'],
  investigating: ['monitoring', 'resolved'],
  monitoring: ['investigating', 'resolved', 'reopened'],
  resolved: ['reopened'],
  suppressed: ['reopened'],
};

export const POSTMORTEM_STATUSES = ['not_started', 'draft', 'in_review', 'published'] as const;
export type PostmortemStatus = (typeof POSTMORTEM_STATUSES)[number];

export const INCIDENT_EVENT_TYPES = [
  'created',
  'status_changed',
  'assigned',
  'severity_changed',
  'comment',
  'alert_linked',
  'notification_sent',
  'notification_failed',
  'resolved',
  'reopened',
  'suppressed',
  'postmortem_updated',
  'exported',
] as const;
export type IncidentEventType = (typeof INCIDENT_EVENT_TYPES)[number];

export const HEALTH_ERROR_CODES = [
  'TIMEOUT',
  'DNS_ERROR',
  'TLS_ERROR',
  'SSRF_BLOCKED',
  'CONNECTION_REFUSED',
  'HTTP_STATUS_MISMATCH',
  'RESPONSE_TOO_LARGE',
  'REDIRECT_LIMIT',
  'NETWORK_ERROR',
] as const;
export type HealthErrorCode = (typeof HEALTH_ERROR_CODES)[number];

export function hasMinRole(role: Role, minimum: Role): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[minimum];
}

export function canManageOrg(role: Role): boolean {
  return role === 'admin';
}

export function canManageOperations(role: Role): boolean {
  return role === 'admin' || role === 'sre';
}

export function canViewAuditLogs(role: Role, canViewAudit?: boolean): boolean {
  return role === 'admin' || Boolean(canViewAudit);
}
