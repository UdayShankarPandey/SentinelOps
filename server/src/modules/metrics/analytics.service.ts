import mongoose from 'mongoose';
import { IncidentModel } from '../incidents/incident.model.js';
import { HealthCheckModel } from '../services/healthCheck.model.js';
import { ServiceModel } from '../services/service.model.js';
import { AlertModel } from '../alerts/alert.model.js';
import { OrganizationModel, type MaintenanceWindow } from '../organizations/organization.model.js';

export interface ReliabilityIncidentFixture {
  openedAt: Date;
  acknowledgedAt: Date | null;
  resolvedAt: Date | null;
  status: string;
}

export interface ReliabilityCheckFixture {
  checkedAt: Date;
  status: 'up' | 'degraded' | 'down';
}

export function isInMaintenanceWindow(
  ts: Date,
  windows: Array<Pick<MaintenanceWindow, 'startsAt' | 'endsAt'>>,
): boolean {
  const ms = ts.getTime();
  return windows.some((w) => ms >= new Date(w.startsAt).getTime() && ms <= new Date(w.endsAt).getTime());
}

/**
 * Pure, deterministic reliability calculation functions (Blueprint Section 09).
 * Tested directly against fixtures in tests/unit/reliabilityAnalytics.test.ts.
 */
export function computeMtta(incidents: ReliabilityIncidentFixture[]) {
  const validDurations: number[] = [];
  let excludedCount = 0;

  for (const inc of incidents) {
    if (!inc.openedAt || !inc.acknowledgedAt) {
      excludedCount += 1;
      continue;
    }
    const diff = inc.acknowledgedAt.getTime() - inc.openedAt.getTime();
    if (!Number.isFinite(diff) || diff < 0) {
      excludedCount += 1;
      continue;
    }
    validDurations.push(diff);
  }

  const avgMs =
    validDurations.length > 0
      ? Math.round(validDurations.reduce((a, b) => a + b, 0) / validDurations.length)
      : null;

  return {
    valueMs: avgMs,
    valueMinutes: avgMs !== null ? Number((avgMs / 60_000).toFixed(2)) : null,
    sampleCount: validDurations.length,
    excludedCount,
    definition: 'Average(acknowledgedAt - openedAt) for incidents with both valid timestamps where acknowledgedAt >= openedAt.',
  };
}

export function computeMttr(incidents: ReliabilityIncidentFixture[]) {
  const validDurations: number[] = [];
  let excludedCount = 0;

  for (const inc of incidents) {
    if (inc.status !== 'resolved' || !inc.openedAt || !inc.resolvedAt) {
      excludedCount += 1;
      continue;
    }
    const diff = inc.resolvedAt.getTime() - inc.openedAt.getTime();
    if (!Number.isFinite(diff) || diff < 0) {
      excludedCount += 1;
      continue;
    }
    validDurations.push(diff);
  }

  const avgMs =
    validDurations.length > 0
      ? Math.round(validDurations.reduce((a, b) => a + b, 0) / validDurations.length)
      : null;

  return {
    valueMs: avgMs,
    valueMinutes: avgMs !== null ? Number((avgMs / 60_000).toFixed(2)) : null,
    sampleCount: validDurations.length,
    excludedCount,
    definition: 'Average(resolvedAt - openedAt) for resolved incidents where resolvedAt >= openedAt.',
  };
}

export function computeAvailabilityAndSla(
  checks: ReliabilityCheckFixture[],
  maintenanceWindows: Array<Pick<MaintenanceWindow, 'startsAt' | 'endsAt'>>,
  sloTargetPercent: number,
  bucketMinutes = 5,
) {
  const eligible = checks.filter((c) => !isInMaintenanceWindow(c.checkedAt, maintenanceWindows));
  const excludedMaintenanceChecks = checks.length - eligible.length;

  const successful = eligible.filter((c) => c.status === 'up' || c.status === 'degraded').length;
  const strictHealthy = eligible.filter((c) => c.status === 'up').length;
  const availabilityPercent =
    eligible.length > 0 ? Number(((successful / eligible.length) * 100).toFixed(3)) : null;

  // SLA compliance: eligible 5-min buckets meeting >= sloTargetPercent check success
  const bucketSizeMs = bucketMinutes * 60_000;
  const buckets = new Map<number, { ok: number; total: number }>();
  for (const c of eligible) {
    const key = Math.floor(c.checkedAt.getTime() / bucketSizeMs);
    const entry = buckets.get(key) ?? { ok: 0, total: 0 };
    entry.total += 1;
    if (c.status === 'up' || c.status === 'degraded') entry.ok += 1;
    buckets.set(key, entry);
  }
  let compliantBuckets = 0;
  for (const b of buckets.values()) {
    if ((b.ok / b.total) * 100 >= Math.min(sloTargetPercent, 100)) {
      compliantBuckets += 1;
    }
  }
  const slaCompliancePercent =
    buckets.size > 0 ? Number(((compliantBuckets / buckets.size) * 100).toFixed(3)) : null;

  // Error budget
  const allowedUnreliabilityPercent = Number((100 - sloTargetPercent).toFixed(4));
  const consumedUnreliabilityPercent =
    availabilityPercent !== null ? Number(Math.max(0, 100 - availabilityPercent).toFixed(4)) : 0;
  const remainingBudgetPercent =
    allowedUnreliabilityPercent > 0 && availabilityPercent !== null
      ? Number(
          Math.max(
            0,
            ((allowedUnreliabilityPercent - consumedUnreliabilityPercent) /
              allowedUnreliabilityPercent) *
              100,
          ).toFixed(2),
        )
      : availabilityPercent !== null && consumedUnreliabilityPercent === 0
        ? 100
        : 0;
  const burnRate =
    allowedUnreliabilityPercent > 0
      ? Number((consumedUnreliabilityPercent / allowedUnreliabilityPercent).toFixed(2))
      : 0;

  return {
    availabilityPercent,
    totalEligibleChecks: eligible.length,
    successfulEligibleChecks: successful,
    strictHealthyChecks: strictHealthy,
    excludedMaintenanceChecks,
    slaCompliancePercent,
    eligibleBuckets: buckets.size,
    compliantBuckets,
    errorBudget: {
      sloTargetPercent,
      allowedUnreliabilityPercent,
      consumedUnreliabilityPercent,
      remainingBudgetPercent,
      burnRate,
      exhausted: remainingBudgetPercent <= 0 && consumedUnreliabilityPercent > allowedUnreliabilityPercent,
    },
    definitions: {
      availability:
        'Successful eligible checks (up or degraded) / total eligible checks × 100, excluding maintenance windows.',
      slaCompliance: `Eligible ${bucketMinutes}-minute windows meeting the configured SLO objective / total eligible windows × 100.`,
      errorBudget:
        'Allowed unreliability = (100 - SLO target %); remaining budget tracks consumed unreliability against that allowance.',
    },
  };
}

export async function getReliabilityAnalytics(params: {
  organizationId: string;
  from?: Date;
  to?: Date;
  serviceId?: string;
  source?: 'all' | 'live' | 'simulated';
}) {
  const from = params.from ?? new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const to = params.to ?? new Date();
  const orgObjId = new mongoose.Types.ObjectId(params.organizationId);

  const [org, services] = await Promise.all([
    OrganizationModel.findById(orgObjId).select('settings').lean(),
    ServiceModel.find({
      organizationId: orgObjId,
      ...(params.serviceId && mongoose.isValidObjectId(params.serviceId)
        ? { _id: new mongoose.Types.ObjectId(params.serviceId) }
        : {}),
    }).lean(),
  ]);

  const maintenanceWindows = org?.settings?.maintenanceWindows ?? [];
  const defaultSlo = org?.settings?.sloTargetPercent ?? 99.9;

  const incFilter: Record<string, unknown> = {
    organizationId: orgObjId,
    openedAt: { $gte: from, $lte: to },
  };
  if (params.serviceId && mongoose.isValidObjectId(params.serviceId)) {
    incFilter.affectedServiceIds = new mongoose.Types.ObjectId(params.serviceId);
  }
  if (params.source && params.source !== 'all') {
    incFilter.source = params.source;
  }

  const checkFilter: Record<string, unknown> = {
    organizationId: orgObjId,
    checkedAt: { $gte: from, $lte: to },
  };
  if (params.serviceId && mongoose.isValidObjectId(params.serviceId)) {
    checkFilter.serviceId = new mongoose.Types.ObjectId(params.serviceId);
  }
  if (params.source && params.source !== 'all') {
    checkFilter.source = params.source;
  }

  const [incidents, checks] = await Promise.all([
    IncidentModel.find(incFilter)
      .select('openedAt acknowledgedAt resolvedAt status severity source affectedServiceIds')
      .lean(),
    HealthCheckModel.find(checkFilter)
      .select('serviceId checkedAt status latencyMs source')
      .sort({ checkedAt: 1 })
      .lean(),
  ]);

  const mtta = computeMtta(incidents);
  const mttr = computeMttr(incidents);
  const availability = computeAvailabilityAndSla(checks, maintenanceWindows, defaultSlo);

  // Daily/hourly incident & availability trend buckets
  const rangeMs = to.getTime() - from.getTime();
  const bucketMs = rangeMs <= 24 * 3600_000 ? 3600_000 : 24 * 3600_000;
  const trendMap = new Map<string, { ts: string; up: number; total: number; latencySum: number; incidents: number }>();

  for (const c of checks) {
    const bucket = new Date(Math.floor(c.checkedAt.getTime() / bucketMs) * bucketMs).toISOString();
    const row = trendMap.get(bucket) ?? { ts: bucket, up: 0, total: 0, latencySum: 0, incidents: 0 };
    row.total += 1;
    if (c.status === 'up' || c.status === 'degraded') row.up += 1;
    row.latencySum += c.latencyMs;
    trendMap.set(bucket, row);
  }
  for (const inc of incidents) {
    const bucket = new Date(Math.floor(inc.openedAt.getTime() / bucketMs) * bucketMs).toISOString();
    const row = trendMap.get(bucket) ?? { ts: bucket, up: 0, total: 0, latencySum: 0, incidents: 0 };
    row.incidents += 1;
    trendMap.set(bucket, row);
  }
  const trend = [...trendMap.values()]
    .sort((a, b) => a.ts.localeCompare(b.ts))
    .map((r) => ({
      timestamp: r.ts,
      availabilityPercent: r.total > 0 ? Number(((r.up / r.total) * 100).toFixed(2)) : null,
      avgLatencyMs: r.total > 0 ? Math.round(r.latencySum / r.total) : null,
      checkCount: r.total,
      incidentCount: r.incidents,
    }));

  // Per-service SLO breakdown
  const checksByService = new Map<string, ReliabilityCheckFixture[]>();
  for (const c of checks) {
    const sid = c.serviceId.toString();
    const list = checksByService.get(sid) ?? [];
    list.push(c);
    checksByService.set(sid, list);
  }

  const perServiceSlo = services.map((svc) => {
    const svcChecks = checksByService.get(svc._id.toString()) ?? [];
    const stats = computeAvailabilityAndSla(
      svcChecks,
      maintenanceWindows,
      svc.sloTargetPercent ?? defaultSlo,
    );
    return {
      serviceId: svc._id.toString(),
      serviceName: svc.name,
      environment: svc.environment,
      isSimulated: Boolean(svc.isSimulated),
      sloTargetPercent: svc.sloTargetPercent ?? defaultSlo,
      availabilityPercent: stats.availabilityPercent,
      slaCompliancePercent: stats.slaCompliancePercent,
      totalEligibleChecks: stats.totalEligibleChecks,
      errorBudget: stats.errorBudget,
    };
  });

  const severityBreakdown: Record<string, number> = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const inc of incidents) {
    severityBreakdown[inc.severity] = (severityBreakdown[inc.severity] ?? 0) + 1;
  }

  const sourcesPresent = [...new Set([...checks.map((c) => c.source), ...incidents.map((i) => i.source)])];

  return {
    range: { from: from.toISOString(), to: to.toISOString() },
    sourceFilter: params.source ?? 'all',
    sourcesPresent,
    population: {
      totalIncidents: incidents.length,
      resolvedIncidents: incidents.filter((i) => i.status === 'resolved').length,
      totalChecks: checks.length,
      maintenanceWindowsApplied: maintenanceWindows.length,
    },
    mtta,
    mttr,
    ...availability,
    severityBreakdown,
    trend,
    perServiceSlo,
    caveats: [
      'Availability excludes health checks falling inside configured organization maintenance windows.',
      'MTTR measures total time from incident openedAt to resolvedAt (not repair-only time).',
      sourcesPresent.includes('simulated')
        ? 'Contains simulated demo telemetry — do not interpret as live production SLA performance.'
        : 'All included samples originate from live worker checks or authenticated ingestion.',
    ],
  };
}

export async function getOverviewSummary(organizationId: string) {
  const orgObjId = new mongoose.Types.ObjectId(organizationId);
  const last24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const [services, activeAlerts, openIncidents, recentChecks, reliability] = await Promise.all([
    ServiceModel.find({ organizationId: orgObjId }).sort({ name: 1 }).lean(),
    AlertModel.find({ organizationId: orgObjId, isActive: true })
      .sort({ lastSeenAt: -1 })
      .limit(10)
      .lean(),
    IncidentModel.find({
      organizationId: orgObjId,
      status: { $in: ['open', 'acknowledged', 'investigating', 'monitoring'] },
    })
      .sort({ openedAt: -1 })
      .limit(10)
      .lean(),
    HealthCheckModel.find({
      organizationId: orgObjId,
      checkedAt: { $gte: last24h },
    })
      .select('status latencyMs checkedAt source')
      .sort({ checkedAt: -1 })
      .limit(300)
      .lean(),
    getReliabilityAnalytics({ organizationId, from: last24h, to: new Date() }),
  ]);

  const statusCounts = { healthy: 0, degraded: 0, down: 0, unknown: 0, paused: 0 };
  for (const s of services) {
    statusCounts[s.currentStatus] = (statusCounts[s.currentStatus] ?? 0) + 1;
  }

  const avgLatencyMs =
    recentChecks.length > 0
      ? Math.round(recentChecks.reduce((a, b) => a + b.latencyMs, 0) / recentChecks.length)
      : null;

  const hasSimulated =
    services.some((s) => s.isSimulated) || recentChecks.some((c) => c.source === 'simulated');

  return {
    services: {
      total: services.length,
      ...statusCounts,
    },
    activeAlertsCount: activeAlerts.length,
    openIncidentsCount: openIncidents.length,
    avgLatencyMs24h: avgLatencyMs,
    availabilityPercent24h: reliability.availabilityPercent,
    mttaMinutes24h: reliability.mtta.valueMinutes,
    mttrMinutes24h: reliability.mttr.valueMinutes,
    trend24h: reliability.trend,
    hasSimulatedData: hasSimulated,
    activeIncidents: openIncidents.map((i) => ({
      id: i._id.toString(),
      incidentKey: i.incidentKey,
      title: i.title,
      severity: i.severity,
      status: i.status,
      openedAt: i.openedAt.toISOString(),
      alertCount: i.alertIds.length,
      source: i.source,
    })),
    activeAlerts: activeAlerts.map((a) => ({
      id: a._id.toString(),
      title: a.title,
      severity: a.severity,
      status: a.status,
      serviceId: a.serviceId.toString(),
      occurrenceCount: a.occurrenceCount,
      lastSeenAt: a.lastSeenAt.toISOString(),
      source: a.source,
    })),
  };
}
