import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { loadEnv } from '../config/env.js';
import { connectDatabase, disconnectDatabase } from '../config/database.js';
import { UserModel } from '../modules/auth/user.model.js';
import { OrganizationModel } from '../modules/organizations/organization.model.js';
import { MembershipModel } from '../modules/memberships/membership.model.js';
import { ServiceModel } from '../modules/services/service.model.js';
import { ServiceDependencyModel } from '../modules/dependencies/dependency.model.js';
import { HealthCheckModel } from '../modules/services/healthCheck.model.js';
import { MetricSampleModel } from '../modules/metrics/metricSample.model.js';
import { AlertRuleModel } from '../modules/alert-rules/alertRule.model.js';
import { AlertModel } from '../modules/alerts/alert.model.js';
import { buildAlertFingerprint } from '../modules/alerts/alert.service.js';
import { IncidentModel } from '../modules/incidents/incident.model.js';
import { IncidentEventModel } from '../modules/incidents/incidentEvent.model.js';
import { CounterModel } from '../modules/incidents/counter.model.js';
import { OnCallPolicyModel } from '../modules/on-call/onCallPolicy.model.js';
import { SuppressionWindowModel } from '../modules/suppressions/suppression.model.js';
import { NotificationModel } from '../modules/notifications/notification.model.js';
import { AuditLogModel } from '../modules/audit/auditLog.model.js';
import { METRIC_UNIT_MAP, type Role } from '../shared/constants.js';

export interface SeedSummary {
  acmeOrgId: string;
  globexOrgId: string;
  demoAccounts: Array<{ email: string; role: Role; org: string }>;
  seeded: boolean;
}

/**
 * Idempotent simulated demo dataset seeder.
 * ALL demo organizations, services, health checks, and metrics are strictly tagged as simulated.
 */
export async function runSeed(options?: { bcryptRounds?: number }): Promise<SeedSummary> {
  const password = process.env.SEED_DEMO_PASSWORD || 'DemoOnly!ChangeMe2026';
  const rounds = options?.bcryptRounds ?? 10;

  const existingAcme = await OrganizationModel.findOne({ slug: 'acme-demo' }).lean();
  const existingGlobex = await OrganizationModel.findOne({ slug: 'globex-demo' }).lean();

  if (existingAcme && existingGlobex) {
    return {
      acmeOrgId: existingAcme._id.toString(),
      globexOrgId: existingGlobex._id.toString(),
      demoAccounts: [
        { email: 'admin@acme.sentinelops.local', role: 'admin', org: 'acme-demo' },
        { email: 'sre@acme.sentinelops.local', role: 'sre', org: 'acme-demo' },
        { email: 'dev@acme.sentinelops.local', role: 'developer', org: 'acme-demo' },
        { email: 'viewer@acme.sentinelops.local', role: 'viewer', org: 'acme-demo' },
        { email: 'admin@globex.sentinelops.local', role: 'admin', org: 'globex-demo' },
      ],
      seeded: false,
    };
  }

  const passwordHash = await bcrypt.hash(password, rounds);

  const ensureUser = async (email: string, displayName: string) => {
    const emailNormalized = email.toLowerCase();
    const existing = await UserModel.findOne({ emailNormalized });
    if (existing) return existing;
    return UserModel.create({
      emailNormalized,
      passwordHash,
      displayName,
      status: 'active',
    });
  };

  const acmeAdmin = await ensureUser('admin@acme.sentinelops.local', 'Elena Vance (Admin)');
  const acmeSre = await ensureUser('sre@acme.sentinelops.local', 'Marcus Chen (SRE)');
  const acmeDev = await ensureUser('dev@acme.sentinelops.local', 'Priya Nair (Developer)');
  const acmeViewer = await ensureUser('viewer@acme.sentinelops.local', 'Jordan Lee (Viewer)');
  const globexAdmin = await ensureUser('admin@globex.sentinelops.local', 'David Okafor (Globex Admin)');

  const acmeOrg =
    existingAcme ??
    (await OrganizationModel.create({
      name: 'Acme Cloud Ops (Simulated Demo)',
      slug: 'acme-demo',
      createdBy: acmeAdmin._id,
      settings: {
        isDemo: true,
        retentionDaysHealthChecks: 30,
        retentionDaysMetrics: 30,
        alertQuotaPerHour: 200,
        defaultCheckIntervalSeconds: 60,
        allowedSkewSeconds: 300,
        timezone: 'UTC',
        sloTargetPercent: 99.5,
        maintenanceWindows: [
          {
            id: 'mw_seed_01',
            label: 'Planned DB Minor Upgrade (Excluded)',
            startsAt: new Date(Date.now() - 18 * 3600_000),
            endsAt: new Date(Date.now() - 17.5 * 3600_000),
          },
        ],
      },
    }));

  const globexOrg =
    existingGlobex ??
    (await OrganizationModel.create({
      name: 'Globex Payments (Tenant B Demo)',
      slug: 'globex-demo',
      createdBy: globexAdmin._id,
      settings: {
        isDemo: true,
        retentionDaysHealthChecks: 30,
        retentionDaysMetrics: 30,
        alertQuotaPerHour: 150,
        defaultCheckIntervalSeconds: 60,
        allowedSkewSeconds: 300,
        timezone: 'UTC',
        sloTargetPercent: 99.9,
        maintenanceWindows: [],
      },
    }));

  const ensureMember = async (
    orgId: mongoose.Types.ObjectId,
    userId: mongoose.Types.ObjectId,
    role: Role,
    canViewAudit = false,
  ) => {
    await MembershipModel.updateOne(
      { organizationId: orgId, userId },
      {
        $setOnInsert: {
          role,
          status: 'active',
          canViewAudit: role === 'admin' || canViewAudit,
          invitedBy: acmeAdmin._id,
          joinedAt: new Date(),
        },
      },
      { upsert: true },
    );
  };

  await ensureMember(acmeOrg._id, acmeAdmin._id, 'admin', true);
  await ensureMember(acmeOrg._id, acmeSre._id, 'sre');
  await ensureMember(acmeOrg._id, acmeDev._id, 'developer');
  await ensureMember(acmeOrg._id, acmeViewer._id, 'viewer');
  // Cross-org access demo: Elena is also a viewer in Globex? NO — keep Tenant A & B strictly separated!
  await ensureMember(globexOrg._id, globexAdmin._id, 'admin', true);

  // Seed 6 realistic simulated services in Acme
  const acmeServicesDef = [
    {
      serviceKey: 'api-gateway',
      name: 'API Gateway',
      description: 'Public edge HTTP gateway routing traffic to backend domain APIs.',
      baseUrl: 'https://demo-gateway.acme.example.invalid',
      healthPath: '/health/ready',
      environment: 'demo' as const,
      ownerTeam: 'edge-platform',
      currentStatus: 'healthy' as const,
      lastLatencyMs: 92,
      lastStatusCode: 200,
      sloTargetPercent: 99.9,
      baseLatency: 88,
      spike: false,
    },
    {
      serviceKey: 'auth-service',
      name: 'Auth Service',
      description: 'OAuth2/OIDC token issuance and session verification service.',
      baseUrl: 'https://demo-auth.acme.example.invalid',
      healthPath: '/health',
      environment: 'demo' as const,
      ownerTeam: 'identity',
      currentStatus: 'healthy' as const,
      lastLatencyMs: 64,
      lastStatusCode: 200,
      sloTargetPercent: 99.95,
      baseLatency: 62,
      spike: false,
    },
    {
      serviceKey: 'billing-api',
      name: 'Billing API',
      description: 'Invoicing, ledger calculations, and payment orchestration API.',
      baseUrl: 'https://demo-billing.acme.example.invalid',
      healthPath: '/health/ready',
      environment: 'demo' as const,
      ownerTeam: 'revenue',
      currentStatus: 'degraded' as const,
      lastLatencyMs: 1340,
      lastStatusCode: 200,
      sloTargetPercent: 99.5,
      baseLatency: 210,
      spike: true,
    },
    {
      serviceKey: 'payments-worker',
      name: 'Payments Worker',
      description: 'Asynchronous settlement and retry worker backed by message queue.',
      baseUrl: 'https://demo-payments.acme.example.invalid',
      healthPath: '/health',
      environment: 'demo' as const,
      ownerTeam: 'revenue',
      currentStatus: 'down' as const,
      lastLatencyMs: 4980,
      lastStatusCode: 503,
      lastErrorCode: 'HTTP_STATUS_MISMATCH',
      sloTargetPercent: 99.5,
      baseLatency: 165,
      spike: true,
    },
    {
      serviceKey: 'notification-svc',
      name: 'Notification Service',
      description: 'Email/webhook/in-app alert delivery fan-out service.',
      baseUrl: 'https://demo-notify.acme.example.invalid',
      healthPath: '/health',
      environment: 'demo' as const,
      ownerTeam: 'platform',
      currentStatus: 'healthy' as const,
      lastLatencyMs: 118,
      lastStatusCode: 200,
      sloTargetPercent: 99.0,
      baseLatency: 112,
      spike: false,
    },
    {
      serviceKey: 'search-index',
      name: 'Search Index',
      description: 'Full-text query proxy for operational catalogue & incident search.',
      baseUrl: 'https://demo-search.acme.example.invalid',
      healthPath: '/_health',
      environment: 'demo' as const,
      ownerTeam: 'data-platform',
      currentStatus: 'healthy' as const,
      lastLatencyMs: 145,
      lastStatusCode: 200,
      sloTargetPercent: 99.5,
      baseLatency: 140,
      spike: false,
    },
  ];

  const createdServices = new Map<string, mongoose.Types.ObjectId>();
  const now = Date.now();
  const expiresAt = new Date(now + 30 * 24 * 60 * 60 * 1000);

  for (const def of acmeServicesDef) {
    const svc = await ServiceModel.create({
      organizationId: acmeOrg._id,
      serviceKey: def.serviceKey,
      name: def.name,
      description: def.description,
      baseUrl: def.baseUrl,
      healthPath: def.healthPath,
      url: `${def.baseUrl}${def.healthPath}`,
      environment: def.environment,
      ownerTeam: def.ownerTeam,
      intervalSeconds: 60,
      timeoutMs: 5000,
      expectedStatusMin: 200,
      expectedStatusMax: 299,
      enabled: true,
      tags: ['simulated', def.ownerTeam],
      currentStatus: def.currentStatus,
      lastCheckedAt: new Date(now - 25_000),
      lastLatencyMs: def.lastLatencyMs,
      lastStatusCode: def.lastStatusCode,
      lastErrorCode: def.lastErrorCode ?? null,
      consecutiveFailures: def.currentStatus === 'down' ? 4 : 0,
      consecutiveSuccesses: def.currentStatus === 'healthy' ? 12 : 0,
      failureThreshold: 3,
      recoveryThreshold: 2,
      sloTargetPercent: def.sloTargetPercent,
      isSimulated: true,
      nextCheckAt: new Date(now + 60_000),
      createdBy: acmeAdmin._id,
    });
    createdServices.set(def.serviceKey, svc._id);

    // Seed 24h deterministic simulated telemetry (48 points every 30 min)
    const checks: Array<Record<string, unknown>> = [];
    const samples: Array<Record<string, unknown>> = [];
    for (let i = 47; i >= 0; i -= 1) {
      const ts = new Date(now - i * 30 * 60_000);
      const wave = Math.sin(i * 0.45 + def.serviceKey.length) * 18;
      const inRecentIssue = def.spike && i <= 5;
      const inPastMaint = i === 36;
      const isDown =
        (def.serviceKey === 'payments-worker' && i <= 3) || inPastMaint;
      const latency = Math.max(
        25,
        Math.round(
          isDown
            ? 4950
            : inRecentIssue
              ? 1240 + Math.abs(wave) * 12
              : def.baseLatency + wave,
        ),
      );
      const status = isDown ? 'down' : inRecentIssue ? 'degraded' : 'up';
      const statusCode = isDown ? 503 : 200;
      const errRate = isDown ? 0.68 : inRecentIssue ? 0.12 : 0.004 + Math.abs(wave) * 0.0003;
      const cpu = Number((isDown ? 91 : inRecentIssue ? 79 : 34 + (i % 7) * 3.5).toFixed(1));
      const mem = Number((isDown ? 86 : inRecentIssue ? 74 : 52 + (i % 5) * 2.8).toFixed(1));
      const rps = Number((isDown ? 24 : def.serviceKey === 'api-gateway' ? 420 + wave : 110 + wave).toFixed(1));

      checks.push({
        organizationId: acmeOrg._id,
        serviceId: svc._id,
        checkedAt: ts,
        status,
        latencyMs: latency,
        statusCode,
        errorCode: isDown ? 'HTTP_STATUS_MISMATCH' : null,
        errorMessage: isDown ? '[SIMULATED] Upstream returned HTTP 503' : null,
        responseSizeBytes: isDown ? 128 : 480,
        source: 'simulated',
        jobId: `seed_${def.serviceKey}_${i}`,
        expiresAt,
      });

      const pairs: Array<[keyof typeof METRIC_UNIT_MAP, number]> = [
        ['availability_check', isDown ? 0 : 1],
        ['http_latency_ms', latency],
        ['http_status_code', statusCode],
        ['error_rate', Number(errRate.toFixed(4))],
        ['cpu_percent', cpu],
        ['memory_percent', mem],
        ['request_rate', rps],
      ];
      for (const [metricName, value] of pairs) {
        samples.push({
          organizationId: acmeOrg._id,
          serviceId: svc._id,
          metricName,
          value,
          unit: METRIC_UNIT_MAP[metricName],
          timestamp: ts,
          source: 'simulated',
          labels: { simulated: 'true', env: 'demo' },
          expiresAt,
        });
      }
    }
    await HealthCheckModel.insertMany(checks);
    await MetricSampleModel.insertMany(samples);
  }

  // Dependency graph edges in Acme
  const edges: Array<[string, string, 'calls' | 'depends_on' | 'async_event' | 'reads_from']> = [
    ['api-gateway', 'auth-service', 'calls'],
    ['api-gateway', 'billing-api', 'calls'],
    ['api-gateway', 'search-index', 'reads_from'],
    ['billing-api', 'payments-worker', 'async_event'],
    ['payments-worker', 'notification-svc', 'async_event'],
    ['billing-api', 'auth-service', 'depends_on'],
  ];
  for (const [src, tgt, rel] of edges) {
    await ServiceDependencyModel.create({
      organizationId: acmeOrg._id,
      sourceServiceId: createdServices.get(src)!,
      targetServiceId: createdServices.get(tgt)!,
      relationshipType: rel,
      description: `${src} ${rel.replace('_', ' ')} ${tgt}`,
    });
  }

  // Alert Rules (all 3 detection methods represented)
  const billingId = createdServices.get('billing-api')!;
  const paymentsId = createdServices.get('payments-worker')!;
  const gatewayId = createdServices.get('api-gateway')!;

  const ruleLatency = await AlertRuleModel.create({
    organizationId: acmeOrg._id,
    name: 'High HTTP Latency (>1000ms)',
    description: 'Triggers when HTTP response latency exceeds 1,000 ms for 3 of the last 5 samples.',
    enabled: true,
    detectionMethod: 'static_threshold',
    metric: 'http_latency_ms',
    operator: 'gt',
    threshold: 1000,
    windowSeconds: 600,
    minSampleCount: 3,
    windowSampleCount: 5,
    samplesToTrigger: 3,
    serviceIds: [],
    severity: 'high',
    cooldownSeconds: 180,
    staleAfterSeconds: 3600,
    recoveryPolicy: { consecutiveSuccesses: 2, resolveOnRecovery: true, autoResolveAfterMinutes: null },
    createdBy: acmeSre._id,
  });

  const ruleAvailability = await AlertRuleModel.create({
    organizationId: acmeOrg._id,
    name: 'Service Health Check Failing',
    description: 'Critical alert when availability_check drops to 0.',
    enabled: true,
    detectionMethod: 'static_threshold',
    metric: 'availability_check',
    operator: 'eq',
    threshold: 0,
    windowSeconds: 300,
    minSampleCount: 2,
    windowSampleCount: 3,
    samplesToTrigger: 2,
    serviceIds: [],
    severity: 'critical',
    cooldownSeconds: 120,
    staleAfterSeconds: 3600,
    recoveryPolicy: { consecutiveSuccesses: 2, resolveOnRecovery: true, autoResolveAfterMinutes: null },
    createdBy: acmeSre._id,
  });

  const ruleBaseline = await AlertRuleModel.create({
    organizationId: acmeOrg._id,
    name: 'Latency Rolling Baseline Anomaly',
    description: 'Flags >3σ deviation above recent MAD rolling baseline.',
    enabled: true,
    detectionMethod: 'rolling_baseline',
    metric: 'http_latency_ms',
    operator: 'gt',
    threshold: 3,
    windowSeconds: 1800,
    minSampleCount: 6,
    windowSampleCount: 15,
    samplesToTrigger: 1,
    baselineConfig: {
      zScoreThreshold: 3,
      dispersionType: 'mad',
      direction: 'above',
      baselineSamples: 12,
    },
    serviceIds: [gatewayId, billingId],
    severity: 'medium',
    cooldownSeconds: 300,
    staleAfterSeconds: 3600,
    createdBy: acmeSre._id,
  });

  await AlertRuleModel.create({
    organizationId: acmeOrg._id,
    name: 'Multi-Signal Degradation (Latency + Error Rate)',
    description: 'Correlates latency spike (>800ms) with elevated error rate (>0.10).',
    enabled: true,
    detectionMethod: 'multi_signal',
    metric: 'http_latency_ms',
    operator: 'gt',
    threshold: 800,
    windowSeconds: 900,
    minSampleCount: 1,
    windowSampleCount: 5,
    samplesToTrigger: 1,
    multiSignalConditions: [
      { metric: 'http_latency_ms', operator: 'gt', threshold: 800, minSampleCount: 1 },
      { metric: 'error_rate', operator: 'gt', threshold: 0.1, minSampleCount: 1 },
    ],
    multiSignalLogic: 'all',
    serviceIds: [],
    severity: 'critical',
    cooldownSeconds: 180,
    staleAfterSeconds: 3600,
    createdBy: acmeSre._id,
  });

  // Counter baseline
  await CounterModel.create({ _id: `incidentKey:${acmeOrg._id.toString()}`, seq: 1003 });

  // Active Incidents & Correlated Alerts
  const inc1 = await IncidentModel.create({
    organizationId: acmeOrg._id,
    incidentKey: 'INC-1001',
    title: 'Payments Worker Outage & Billing API Latency Cascade',
    description: '[SIMULATED] Upstream settlement worker returning HTTP 503, causing elevated Billing API queue backpressure and p95 latency spikes.',
    severity: 'critical',
    status: 'investigating',
    owningTeam: 'revenue',
    assigneeId: acmeDev._id, // Assigned to Priya so Developer role ownership workflows can be tested!
    affectedServiceIds: [paymentsId, billingId],
    alertIds: [],
    correlationRationale: {
      rules: ['dependency_path', 'time_proximity'],
      summary:
        'Grouped alerts via dependency path (Billing API → Payments Worker) and time proximity (within 15m window).',
      dependencyPaths: ['Billing API → Payments Worker'],
      windowMinutes: 15,
    },
    openedAt: new Date(now - 52 * 60_000),
    acknowledgedAt: new Date(now - 46 * 60_000),
    investigationStartedAt: new Date(now - 40 * 60_000),
    impactSummary: 'Simulated checkout settlement retries delayed across demo region.',
    rootCauseNotes: 'Investigating simulated worker pool exhaustion.',
    mitigationNotes: 'Scaling worker concurrency in demo sandbox.',
    postmortemStatus: 'not_started',
    source: 'simulated',
    createdBy: acmeSre._id,
  });

  const alert1 = await AlertModel.create({
    organizationId: acmeOrg._id,
    ruleId: ruleAvailability._id,
    serviceId: paymentsId,
    fingerprint: buildAlertFingerprint(acmeOrg._id.toString(), ruleAvailability._id.toString(), paymentsId.toString(), { metric: 'availability_check' }),
    groupingLabels: { metric: 'availability_check' },
    title: 'Service Health Check Failing on Payments Worker',
    status: 'firing',
    isActive: true,
    severity: 'critical',
    detectionMethod: 'static_threshold',
    metric: 'availability_check',
    observedValue: 0,
    threshold: 0,
    explanation: {
      summary: 'availability_check == 0 breached on 3/3 recent samples (latest: 0).',
      details: { method: 'static_threshold', operator: 'eq', values: [0, 0, 0] },
      sampleCount: 3,
      breachCount: 3,
    },
    source: 'simulated',
    firstSeenAt: new Date(now - 52 * 60_000),
    lastSeenAt: new Date(now - 2 * 60_000),
    occurrenceCount: 14,
    consecutiveBreaches: 14,
    consecutiveRecoveries: 0,
    incidentId: inc1._id,
    stateHistory: [{ status: 'firing', at: new Date(now - 52 * 60_000), reason: '3 consecutive 503 health checks' }],
  });

  const alert2 = await AlertModel.create({
    organizationId: acmeOrg._id,
    ruleId: ruleLatency._id,
    serviceId: billingId,
    fingerprint: buildAlertFingerprint(acmeOrg._id.toString(), ruleLatency._id.toString(), billingId.toString(), { metric: 'http_latency_ms' }),
    groupingLabels: { metric: 'http_latency_ms' },
    title: 'High HTTP Latency (>1000ms) on Billing API',
    status: 'acknowledged',
    isActive: true,
    severity: 'high',
    detectionMethod: 'static_threshold',
    metric: 'http_latency_ms',
    observedValue: 1340,
    threshold: 1000,
    explanation: {
      summary: 'http_latency_ms > 1000 breached on 4/5 recent samples (latest: 1340).',
      details: { method: 'static_threshold', operator: 'gt', values: [1340, 1280, 1190, 1085, 890] },
      sampleCount: 5,
      breachCount: 4,
    },
    source: 'simulated',
    firstSeenAt: new Date(now - 48 * 60_000),
    lastSeenAt: new Date(now - 3 * 60_000),
    acknowledgedAt: new Date(now - 42 * 60_000),
    acknowledgedBy: acmeSre._id,
    occurrenceCount: 9,
    consecutiveBreaches: 9,
    consecutiveRecoveries: 0,
    incidentId: inc1._id,
    stateHistory: [
      { status: 'firing', at: new Date(now - 48 * 60_000), reason: 'Latency exceeded 1000ms' },
      { status: 'acknowledged', at: new Date(now - 42 * 60_000), reason: 'Correlated to INC-1001' },
    ],
  });

  inc1.alertIds = [alert1._id, alert2._id];
  await inc1.save();

  await IncidentEventModel.insertMany([
    {
      organizationId: acmeOrg._id,
      incidentId: inc1._id,
      actorId: null,
      actorType: 'worker',
      eventType: 'created',
      payload: { incidentKey: 'INC-1001', severity: 'critical', rationale: inc1.correlationRationale.summary },
      createdAt: new Date(now - 52 * 60_000),
    },
    {
      organizationId: acmeOrg._id,
      incidentId: inc1._id,
      actorId: null,
      actorType: 'worker',
      eventType: 'alert_linked',
      payload: { alertId: alert2._id.toString(), alertTitle: alert2.title, reasons: ['dependency path (Billing API → Payments Worker)', 'within 15m window'] },
      createdAt: new Date(now - 48 * 60_000),
    },
    {
      organizationId: acmeOrg._id,
      incidentId: inc1._id,
      actorId: acmeSre._id,
      actorType: 'user',
      eventType: 'status_changed',
      payload: { from: 'open', to: 'acknowledged', action: 'acknowledged' },
      createdAt: new Date(now - 46 * 60_000),
    },
    {
      organizationId: acmeOrg._id,
      incidentId: inc1._id,
      actorId: acmeSre._id,
      actorType: 'user',
      eventType: 'assigned',
      payload: { assigneeName: 'Priya Nair (Developer)', newAssigneeId: acmeDev._id.toString() },
      createdAt: new Date(now - 44 * 60_000),
    },
    {
      organizationId: acmeOrg._id,
      incidentId: inc1._id,
      actorId: acmeDev._id,
      actorType: 'user',
      eventType: 'status_changed',
      payload: { from: 'acknowledged', to: 'investigating', action: 'investigating' },
      createdAt: new Date(now - 40 * 60_000),
    },
    {
      organizationId: acmeOrg._id,
      incidentId: inc1._id,
      actorId: acmeDev._id,
      actorType: 'user',
      eventType: 'comment',
      payload: { message: 'Confirmed Payments Worker retries saturated connection pool after simulated batch spike.' },
      createdAt: new Date(now - 24 * 60_000),
    },
  ]);

  // Open Incident awaiting triage
  const inc2 = await IncidentModel.create({
    organizationId: acmeOrg._id,
    incidentKey: 'INC-1002',
    title: 'API Gateway Latency Baseline Deviation (Simulated)',
    description: '[SIMULATED] Rolling MAD baseline flagged elevated tail latency on edge routes.',
    severity: 'medium',
    status: 'open',
    owningTeam: 'edge-platform',
    affectedServiceIds: [gatewayId],
    alertIds: [],
    correlationRationale: {
      rules: ['shared_service', 'time_proximity'],
      summary: 'Opened from rolling baseline anomaly rule on API Gateway.',
      dependencyPaths: [],
      windowMinutes: 15,
    },
    openedAt: new Date(now - 14 * 60_000),
    source: 'simulated',
  });

  const alert3 = await AlertModel.create({
    organizationId: acmeOrg._id,
    ruleId: ruleBaseline._id,
    serviceId: gatewayId,
    fingerprint: buildAlertFingerprint(acmeOrg._id.toString(), ruleBaseline._id.toString(), gatewayId.toString(), { metric: 'http_latency_ms' }),
    groupingLabels: { metric: 'http_latency_ms' },
    title: 'Latency Rolling Baseline Anomaly on API Gateway',
    status: 'firing',
    isActive: true,
    severity: 'medium',
    detectionMethod: 'rolling_baseline',
    metric: 'http_latency_ms',
    observedValue: 312,
    threshold: 3,
    explanation: {
      summary: 'http_latency_ms deviated 3.84σ from rolling MAD baseline (value 312 vs center 92 ± 57.3).',
      details: { method: 'rolling_baseline', dispersionType: 'mad', center: 92, dispersion: 57.3, zScore: 3.84 },
      sampleCount: 13,
      breachCount: 1,
    },
    source: 'simulated',
    firstSeenAt: new Date(now - 14 * 60_000),
    lastSeenAt: new Date(now - 4 * 60_000),
    occurrenceCount: 3,
    consecutiveBreaches: 3,
    consecutiveRecoveries: 0,
    incidentId: inc2._id,
    stateHistory: [{ status: 'firing', at: new Date(now - 14 * 60_000), reason: 'z-score exceeded 3.0' }],
  });
  inc2.alertIds = [alert3._id];
  await inc2.save();

  await IncidentEventModel.create({
    organizationId: acmeOrg._id,
    incidentId: inc2._id,
    actorId: null,
    actorType: 'worker',
    eventType: 'created',
    payload: { incidentKey: 'INC-1002', severity: 'medium', sourceAlertId: alert3._id.toString() },
    createdAt: new Date(now - 14 * 60_000),
  });

  // Resolved Incident with published Postmortem
  const inc3 = await IncidentModel.create({
    organizationId: acmeOrg._id,
    incidentKey: 'INC-1003',
    title: 'Auth Service Brief Token Cache Cold Start (Simulated)',
    description: '[SIMULATED] Token validation latency increased for 11 minutes following rolling restart.',
    severity: 'low',
    status: 'resolved',
    owningTeam: 'identity',
    assigneeId: acmeSre._id,
    affectedServiceIds: [createdServices.get('auth-service')!],
    correlationRationale: {
      rules: ['shared_service', 'time_proximity'],
      summary: 'Opened from static threshold rule on Auth Service.',
      dependencyPaths: [],
      windowMinutes: 15,
    },
    openedAt: new Date(now - 14 * 3600_000),
    acknowledgedAt: new Date(now - 13.9 * 3600_000),
    investigationStartedAt: new Date(now - 13.85 * 3600_000),
    monitoringStartedAt: new Date(now - 13.7 * 3600_000),
    resolvedAt: new Date(now - 13.55 * 3600_000),
    impactSummary: 'Approximately 1.8% of token refreshes saw +350ms latency.',
    rootCauseNotes: 'Cache warm-up job was disabled during simulated container swap.',
    mitigationNotes: 'Re-enabled pre-warm readiness probe before shifting traffic.',
    resolutionSummary: 'Latency returned to nominal 62ms baseline; zero dropped sessions.',
    postmortemStatus: 'published',
    postmortem: {
      summary: 'Auth Service experienced an 11-minute latency bump due to un-warmed JWKS cache during simulated rollout.',
      customerImpact: 'Elevated refresh latency (p95 420ms vs 65ms baseline) with zero failed authentications.',
      detection: 'Detected automatically within 2 minutes by static latency rule.',
      contributingFactors: 'Readiness probe passed before JWKS cache populated.',
      rootCause: 'Missing cache warm-up step in startup sequence.',
      whatWentWell: 'Fast alert detection, clear correlation context, and zero data loss.',
      whatCouldImprove: 'Gate readiness probe on cache warm-up completion.',
      publishedAt: new Date(now - 10 * 3600_000),
      actionItems: [
        {
          id: 'act_seed_1',
          title: 'Add cache warm-up check to Auth Service /health/ready endpoint',
          ownerId: acmeDev._id,
          dueDate: new Date(now + 5 * 24 * 3600_000),
          status: 'in_progress',
        },
        {
          id: 'act_seed_2',
          title: 'Document rollout warm-up expectations in runbook',
          ownerId: acmeSre._id,
          dueDate: new Date(now + 10 * 24 * 3600_000),
          status: 'done',
        },
      ],
    },
    source: 'simulated',
    createdBy: acmeSre._id,
  });

  await IncidentEventModel.insertMany([
    {
      organizationId: acmeOrg._id,
      incidentId: inc3._id,
      actorId: null,
      actorType: 'worker',
      eventType: 'created',
      payload: { incidentKey: 'INC-1003', severity: 'low' },
      createdAt: new Date(now - 14 * 3600_000),
    },
    {
      organizationId: acmeOrg._id,
      incidentId: inc3._id,
      actorId: acmeSre._id,
      actorType: 'user',
      eventType: 'resolved',
      payload: { from: 'monitoring', to: 'resolved', resolutionSummary: inc3.resolutionSummary },
      createdAt: new Date(now - 13.55 * 3600_000),
    },
  ]);

  // On-call policy & suppression window
  await OnCallPolicyModel.create({
    organizationId: acmeOrg._id,
    name: 'Core Platform Primary Escalation',
    description: 'Immediate page to active SRE, escalating to Org Admin after 15 minutes.',
    team: 'platform',
    severityFilter: ['critical', 'high'],
    activeResponderIds: [acmeSre._id],
    escalationSteps: [
      { order: 1, delayMinutes: 0, targetUserIds: [acmeSre._id], notifyRole: 'sre' },
      { order: 2, delayMinutes: 15, targetUserIds: [acmeAdmin._id], notifyRole: 'admin' },
    ],
    enabled: true,
    createdBy: acmeAdmin._id,
  });

  await SuppressionWindowModel.create({
    organizationId: acmeOrg._id,
    name: 'Weekend Synthetic Load Test Window',
    reason: 'Suppress expected latency spikes during scheduled simulated stress test.',
    serviceIds: [createdServices.get('search-index')!],
    startsAt: new Date(now + 2 * 24 * 3600_000),
    endsAt: new Date(now + 2 * 24 * 3600_000 + 2 * 3600_000),
    active: true,
    createdBy: acmeSre._id,
  });

  await NotificationModel.insertMany([
    {
      organizationId: acmeOrg._id,
      userId: acmeAdmin._id,
      type: 'incident_created',
      severity: 'critical',
      title: 'INC-1001: Payments Worker Outage & Billing API Latency Cascade',
      summary: '[SIMULATED] 2 correlated alerts grouped across dependency path.',
      resourceType: 'incident',
      resourceId: inc1._id.toString(),
      deliveryStatus: 'delivered',
      emailStatus: 'skipped',
    },
    {
      organizationId: acmeOrg._id,
      userId: acmeSre._id,
      type: 'alert_firing',
      severity: 'medium',
      title: 'Latency Rolling Baseline Anomaly on API Gateway',
      summary: 'z-score 3.84σ exceeded 3.0 threshold.',
      resourceType: 'incident',
      resourceId: inc2._id.toString(),
      deliveryStatus: 'delivered',
      emailStatus: 'skipped',
    },
  ]);

  await AuditLogModel.insertMany([
    {
      organizationId: acmeOrg._id,
      actorId: acmeAdmin._id,
      actorRole: 'admin',
      action: 'organization.created',
      resourceType: 'organization',
      resourceId: acmeOrg._id.toString(),
      metadata: { slug: 'acme-demo', isDemo: true, seeded: true },
      requestId: `req_seed_${crypto.randomUUID().slice(0, 8)}`,
    },
    {
      organizationId: acmeOrg._id,
      actorId: acmeSre._id,
      actorRole: 'sre',
      action: 'alert_rule.created',
      resourceType: 'alertRule',
      resourceId: ruleAvailability._id.toString(),
      metadata: { name: ruleAvailability.name, severity: 'critical' },
      requestId: `req_seed_${crypto.randomUUID().slice(0, 8)}`,
    },
  ]);

  // Tenant B (Globex) isolated service for negative cross-tenant testing
  await ServiceModel.create({
    organizationId: globexOrg._id,
    serviceKey: 'globex-settlement',
    name: 'Globex Settlement Core',
    description: '[SIMULATED TENANT B] Isolated service belonging exclusively to Globex.',
    baseUrl: 'https://demo-settlement.globex.example.invalid',
    healthPath: '/health',
    url: 'https://demo-settlement.globex.example.invalid/health',
    environment: 'demo',
    ownerTeam: 'globex-core',
    intervalSeconds: 60,
    timeoutMs: 5000,
    enabled: true,
    isSimulated: true,
    currentStatus: 'healthy',
    lastCheckedAt: new Date(now - 30_000),
    lastLatencyMs: 74,
    lastStatusCode: 200,
    createdBy: globexAdmin._id,
  });

  return {
    acmeOrgId: acmeOrg._id.toString(),
    globexOrgId: globexOrg._id.toString(),
    demoAccounts: [
      { email: 'admin@acme.sentinelops.local', role: 'admin', org: 'acme-demo' },
      { email: 'sre@acme.sentinelops.local', role: 'sre', org: 'acme-demo' },
      { email: 'dev@acme.sentinelops.local', role: 'developer', org: 'acme-demo' },
      { email: 'viewer@acme.sentinelops.local', role: 'viewer', org: 'acme-demo' },
      { email: 'admin@globex.sentinelops.local', role: 'admin', org: 'globex-demo' },
    ],
    seeded: true,
  };
}

// Run as CLI script
const isDirect = process.argv[1]?.includes('seed');
if (isDirect) {
  (async () => {
    const env = loadEnv();
    await connectDatabase(env.MONGODB_URI);
    const result = await runSeed({ bcryptRounds: env.BCRYPT_ROUNDS });
    console.log('Seed completed:', JSON.stringify(result, null, 2));
    await disconnectDatabase();
    process.exit(0);
  })().catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  });
}
