export type Role = 'admin' | 'sre' | 'developer' | 'viewer';
export type ServiceStatus = 'healthy' | 'degraded' | 'down' | 'unknown' | 'paused';
export type ServiceEnvironment = 'production' | 'staging' | 'development' | 'demo';
export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type IncidentSeverity = 'critical' | 'high' | 'medium' | 'low';
export type AlertStatus = 'pending' | 'firing' | 'acknowledged' | 'resolved' | 'suppressed';
export type IncidentStatus =
  | 'open'
  | 'acknowledged'
  | 'investigating'
  | 'monitoring'
  | 'resolved'
  | 'suppressed';
export type DataSource = 'live' | 'ingested' | 'simulated';
export type Freshness = 'fresh' | 'delayed' | 'stale' | 'paused' | 'never';
export type DetectionMethod = 'static_threshold' | 'rolling_baseline' | 'multi_signal';
export type ComparisonOperator = 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq';
export type PostmortemStatus = 'not_started' | 'draft' | 'in_review' | 'published';

export type MetricName =
  | 'availability_check'
  | 'http_latency_ms'
  | 'http_status_code'
  | 'error_rate'
  | 'cpu_percent'
  | 'memory_percent'
  | 'request_rate';

export interface ApiMeta {
  requestId?: string;
  timestamp: string;
  nextCursor?: string | null;
  hasMore?: boolean;
  total?: number;
  unreadCount?: number;
}

export interface ApiEnvelope<T> {
  data: T;
  meta: ApiMeta;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: Array<{ field: string; message: string }>;
  };
  requestId: string;
}

export interface User {
  id: string;
  email: string;
  displayName: string;
  status: string;
  createdAt: string;
}

export interface UserOrganization {
  organizationId: string;
  name: string;
  slug: string;
  role: Role;
  canViewAudit: boolean;
  isDemo: boolean;
}

export interface SessionResponse {
  accessToken: string;
  expiresInSeconds: number;
  csrfToken: string;
  user: User;
  organizations: UserOrganization[];
}

export interface MaintenanceWindow {
  id: string;
  label: string;
  startsAt: string;
  endsAt: string;
}

export interface OrganizationDetail {
  id: string;
  name: string;
  slug: string;
  currentRole: Role;
  settings: {
    retentionDaysHealthChecks: number;
    retentionDaysMetrics: number;
    alertQuotaPerHour: number;
    defaultCheckIntervalSeconds: number;
    allowedSkewSeconds: number;
    isDemo: boolean;
    timezone: string;
    sloTargetPercent: number;
    maintenanceWindows: MaintenanceWindow[];
  };
  createdAt: string;
  updatedAt: string;
}

export interface OrgMember {
  id: string;
  userId: string;
  displayName: string;
  email?: string;
  role: Role;
  status: string;
  canViewAudit?: boolean;
  joinedAt?: string | null;
}

export interface ServiceItem {
  id: string;
  organizationId: string;
  serviceKey: string;
  name: string;
  description: string;
  baseUrl: string;
  healthPath: string;
  url: string;
  environment: ServiceEnvironment;
  ownerTeam: string;
  intervalSeconds: number;
  timeoutMs: number;
  expectedStatusMin: number;
  expectedStatusMax: number;
  enabled: boolean;
  tags: string[];
  currentStatus: ServiceStatus;
  lastCheckedAt: string | null;
  lastLatencyMs: number | null;
  lastStatusCode: number | null;
  lastErrorCode: string | null;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  failureThreshold: number;
  recoveryThreshold: number;
  sloTargetPercent: number;
  isSimulated: boolean;
  freshness: Freshness;
  source: DataSource;
  createdAt: string;
  updatedAt: string;
}

export interface HealthCheckItem {
  id: string;
  serviceId: string;
  checkedAt: string;
  status: 'up' | 'degraded' | 'down';
  latencyMs: number;
  statusCode: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  responseSizeBytes: number;
  source: 'live' | 'simulated';
}

export interface MetricCatalogueItem {
  name: MetricName;
  unit: string;
  label: string;
  description: string;
  caveat: string;
}

export interface MetricSampleItem {
  id: string;
  serviceId: string;
  metricName: MetricName;
  value: number;
  unit: string;
  timestamp: string;
  source: DataSource;
  labels: Record<string, string>;
}

export interface MetricsQueryResponse {
  range: { from: string; to: string };
  sourceFilter: string;
  sourcesPresent: DataSource[];
  latestTimestamp: string | null;
  count: number;
  samples: MetricSampleItem[];
}

export interface DependencyGraphResponse {
  nodes: Array<{
    id: string;
    name: string;
    serviceKey: string;
    environment: ServiceEnvironment;
    ownerTeam: string;
    currentStatus: ServiceStatus;
    lastLatencyMs: number | null;
    isSimulated: boolean;
  }>;
  edges: Array<{
    id: string;
    sourceServiceId: string;
    targetServiceId: string;
    relationshipType: 'calls' | 'depends_on' | 'async_event' | 'reads_from' | 'writes_to';
    description: string;
  }>;
}

export interface ServiceImpactResponse {
  serviceId: string;
  serviceName: string;
  upstream: Array<{ id: string; name: string; status: string; depth: number; path: string[] }>;
  downstreamImpacted: Array<{ id: string; name: string; status: string; depth: number; path: string[] }>;
}

export interface AlertRuleItem {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  detectionMethod: DetectionMethod;
  metric: MetricName;
  operator: ComparisonOperator;
  threshold: number;
  windowSeconds: number;
  minSampleCount: number;
  windowSampleCount: number;
  samplesToTrigger: number;
  baselineConfig: {
    zScoreThreshold: number;
    dispersionType: 'stddev' | 'mad';
    direction: 'above' | 'below' | 'both';
    baselineSamples: number;
  };
  multiSignalConditions: Array<{
    metric: MetricName;
    operator: ComparisonOperator;
    threshold: number;
    minSampleCount: number;
  }>;
  multiSignalLogic: 'all' | 'any';
  serviceIds: string[];
  environmentScope: ServiceEnvironment | null;
  severity: Severity;
  cooldownSeconds: number;
  staleAfterSeconds: number;
  recoveryPolicy: {
    consecutiveSuccesses: number;
    resolveOnRecovery: boolean;
    autoResolveAfterMinutes: number | null;
  };
  createdAt: string;
  updatedAt: string;
}

export interface AlertItem {
  id: string;
  ruleId: string;
  ruleName: string | null;
  serviceId: string;
  serviceName: string | null;
  serviceEnvironment: string | null;
  fingerprint: string;
  title: string;
  status: AlertStatus;
  isActive: boolean;
  severity: Severity;
  detectionMethod: DetectionMethod;
  metric: MetricName;
  observedValue: number;
  threshold: number;
  explanation: {
    summary: string;
    details: Record<string, unknown>;
    sampleCount: number;
    breachCount: number;
  };
  source: DataSource;
  firstSeenAt: string;
  lastSeenAt: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  occurrenceCount: number;
  incidentId: string | null;
  stateHistory: Array<{ status: AlertStatus; at: string; reason: string }>;
}

export interface PostmortemActionItem {
  id: string;
  title: string;
  ownerId: string | null;
  dueDate: string | null;
  status: 'open' | 'in_progress' | 'done';
}

export interface IncidentItem {
  id: string;
  incidentKey: string;
  title: string;
  description: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  owningTeam: string;
  assigneeId: string | null;
  assignee: { id: string; displayName: string } | null;
  affectedServiceIds: string[];
  affectedServices: Array<{ id: string; name: string; currentStatus: string }>;
  alertIds: string[];
  correlationRationale: {
    rules: string[];
    summary: string;
    dependencyPaths: string[];
    windowMinutes: number;
  };
  allowedNextTransitions: string[];
  openedAt: string;
  acknowledgedAt: string | null;
  investigationStartedAt: string | null;
  monitoringStartedAt: string | null;
  resolvedAt: string | null;
  suppressedAt: string | null;
  suppressionReason: string | null;
  reopenCount: number;
  impactSummary: string;
  rootCauseNotes: string;
  mitigationNotes: string;
  resolutionSummary: string;
  postmortemStatus: PostmortemStatus;
  postmortem: {
    summary: string;
    customerImpact: string;
    detection: string;
    contributingFactors: string;
    rootCause: string;
    whatWentWell: string;
    whatCouldImprove: string;
    publishedAt: string | null;
    actionItems: PostmortemActionItem[];
  };
  source: DataSource;
  createdAt: string;
  updatedAt: string;
}

export interface IncidentTimelineEvent {
  id: string;
  actorType: 'user' | 'system' | 'worker';
  actor: { id: string; displayName: string } | null;
  eventType: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface IncidentDetailResponse extends IncidentItem {
  linkedAlerts: Array<{
    id: string;
    title: string;
    status: AlertStatus;
    severity: Severity;
    metric: MetricName;
    observedValue: number;
    threshold: number;
    explanation: { summary: string; sampleCount: number; breachCount: number };
    occurrenceCount: number;
    firstSeenAt: string;
    lastSeenAt: string;
    source: DataSource;
    serviceId: string;
  }>;
  timeline: IncidentTimelineEvent[];
}

export interface OverviewResponse {
  services: {
    total: number;
    healthy: number;
    degraded: number;
    down: number;
    unknown: number;
    paused: number;
  };
  activeAlertsCount: number;
  openIncidentsCount: number;
  avgLatencyMs24h: number | null;
  availabilityPercent24h: number | null;
  mttaMinutes24h: number | null;
  mttrMinutes24h: number | null;
  hasSimulatedData: boolean;
  trend24h: Array<{
    timestamp: string;
    availabilityPercent: number | null;
    avgLatencyMs: number | null;
    checkCount: number;
    incidentCount: number;
  }>;
  activeIncidents: Array<{
    id: string;
    incidentKey: string;
    title: string;
    severity: IncidentSeverity;
    status: IncidentStatus;
    openedAt: string;
    alertCount: number;
    source: DataSource;
  }>;
  activeAlerts: Array<{
    id: string;
    title: string;
    severity: Severity;
    status: AlertStatus;
    serviceId: string;
    occurrenceCount: number;
    lastSeenAt: string;
    source: DataSource;
  }>;
}

export interface ReliabilityResponse {
  range: { from: string; to: string };
  sourceFilter: string;
  sourcesPresent: DataSource[];
  population: {
    totalIncidents: number;
    resolvedIncidents: number;
    totalChecks: number;
    maintenanceWindowsApplied: number;
  };
  mtta: { valueMs: number | null; valueMinutes: number | null; sampleCount: number; excludedCount: number; definition: string };
  mttr: { valueMs: number | null; valueMinutes: number | null; sampleCount: number; excludedCount: number; definition: string };
  availabilityPercent: number | null;
  totalEligibleChecks: number;
  successfulEligibleChecks: number;
  excludedMaintenanceChecks: number;
  slaCompliancePercent: number | null;
  eligibleBuckets: number;
  compliantBuckets: number;
  errorBudget: {
    sloTargetPercent: number;
    allowedUnreliabilityPercent: number;
    consumedUnreliabilityPercent: number;
    remainingBudgetPercent: number;
    burnRate: number;
    exhausted: boolean;
  };
  definitions?: {
    availability: string;
    slaCompliance: string;
    errorBudget: string;
  };
  severityBreakdown: Record<string, number>;
  trend: Array<{
    timestamp: string;
    availabilityPercent: number | null;
    avgLatencyMs: number | null;
    checkCount: number;
    incidentCount: number;
  }>;
  perServiceSlo: Array<{
    serviceId: string;
    serviceName: string;
    environment: string;
    isSimulated: boolean;
    sloTargetPercent: number;
    availabilityPercent: number | null;
    slaCompliancePercent: number | null;
    totalEligibleChecks: number;
    errorBudget: {
      sloTargetPercent: number;
      allowedUnreliabilityPercent: number;
      consumedUnreliabilityPercent: number;
      remainingBudgetPercent: number;
      burnRate: number;
      exhausted: boolean;
    };
  }>;
  caveats: string[];
}

export interface PostmortemSummaryItem {
  id: string;
  incidentKey: string;
  title: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  postmortemStatus: PostmortemStatus;
  assigneeName: string | null;
  resolvedAt: string | null;
  actionItemsCount: number;
  openActionItemsCount: number;
  summary: string;
  rootCause: string;
  source: DataSource;
  updatedAt: string;
}

export interface NotificationItem {
  id: string;
  type: string;
  severity: string;
  title: string;
  summary: string;
  resourceType: string | null;
  resourceId: string | null;
  readAt: string | null;
  deliveryStatus: string;
  emailStatus: string;
  createdAt: string;
}

export interface AuditLogItem {
  id: string;
  actor: { id: string; displayName: string; email: string } | null;
  actorRole: string;
  action: string;
  resourceType: string;
  resourceId: string;
  metadata: Record<string, unknown>;
  requestId: string;
  ipAddress: string | null;
  createdAt: string;
}

export interface IngestionKeyItem {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  status: 'active' | 'revoked';
  service: { id: string; name: string; serviceKey: string; environment: string; isSimulated: boolean } | null;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface OnCallPolicyItem {
  id: string;
  name: string;
  description: string;
  team: string;
  escalationSteps: Array<{
    order: number;
    delayMinutes: number;
    targetUserIds: string[];
    notifyRole: string | null;
  }>;
  activeResponderIds: string[];
  severityFilter: IncidentSeverity[];
  enabled: boolean;
}

export interface SuppressionWindowItem {
  id: string;
  name: string;
  reason: string;
  serviceIds: string[];
  startsAt: string;
  endsAt: string;
  active: boolean;
  createdAt: string;
}

export interface SystemMetricsResponse {
  api: {
    startedAt: string;
    totalRequests: number;
    errorRequests: number;
    errorRate: number;
    avgLatencyMs: number;
    p95LatencyMs: number;
    statusCounts: Record<string, number>;
  };
  dependencies: {
    mongodb: { ok: boolean; latencyMs?: number; error?: string };
    queue: { ok: boolean; driver: string; latencyMs?: number; error?: string };
  };
  queues: Array<{
    name: string;
    driver: string;
    waiting: number;
    active: number;
    completed: number;
    failed: number;
    delayed: number;
  }>;
  sockets: { connectedClients: number; activeRooms: number };
  notificationDeliveryFailures: number;
  workers: Array<{
    id: string;
    role: string;
    queueDriver: string;
    startedAt: string;
    lastHeartbeatAt: string;
    ageSeconds: number;
    activeJobs: number;
    processedCount: number;
    failedCount: number;
  }>;
}
