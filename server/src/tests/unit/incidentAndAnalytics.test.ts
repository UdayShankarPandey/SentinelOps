import { describe, expect, it } from 'vitest';
import {
  computeAvailabilityAndSla,
  computeMtta,
  computeMttr,
} from '../../modules/metrics/analytics.service.js';
import { isValidIncidentTransition } from '../../modules/incidents/incident.service.js';
import { parseEnv } from '../../config/env.js';
import { decodeCursor, encodeCursor } from '../../shared/pagination.js';
import mongoose from 'mongoose';

describe('Reliability analytics, state machine, pagination, and env validation', () => {
  it('computes MTTA and MTTR accurately while excluding incomplete and negative-duration records', () => {
    const t0 = new Date('2026-01-01T00:00:00.000Z');
    const fixtures = [
      // 5 min ack, 20 min resolve
      { openedAt: t0, acknowledgedAt: new Date(t0.getTime() + 5 * 60_000), resolvedAt: new Date(t0.getTime() + 20 * 60_000), status: 'resolved' },
      // 15 min ack, 40 min resolve
      { openedAt: t0, acknowledgedAt: new Date(t0.getTime() + 15 * 60_000), resolvedAt: new Date(t0.getTime() + 40 * 60_000), status: 'resolved' },
      // Incomplete (not acked or resolved) -> excluded
      { openedAt: t0, acknowledgedAt: null, resolvedAt: null, status: 'open' },
      // Invalid negative timestamp -> excluded
      { openedAt: t0, acknowledgedAt: new Date(t0.getTime() - 60_000), resolvedAt: new Date(t0.getTime() - 10_000), status: 'resolved' },
    ];

    const mtta = computeMtta(fixtures);
    expect(mtta.sampleCount).toBe(2);
    expect(mtta.excludedCount).toBe(2);
    expect(mtta.valueMinutes).toBe(10);

    const mttr = computeMttr(fixtures);
    expect(mttr.sampleCount).toBe(2);
    expect(mttr.excludedCount).toBe(2);
    expect(mttr.valueMinutes).toBe(30);
  });

  it('computes availability, SLA compliance, and error budget excluding maintenance windows', () => {
    const base = new Date('2026-01-01T10:00:00.000Z').getTime();
    const checks = [
      { checkedAt: new Date(base), status: 'up' as const },
      { checkedAt: new Date(base + 60_000), status: 'up' as const },
      { checkedAt: new Date(base + 120_000), status: 'down' as const }, // Eligible failure
      { checkedAt: new Date(base + 180_000), status: 'up' as const },
      // Inside maintenance window -> excluded!
      { checkedAt: new Date(base + 600_000), status: 'down' as const },
    ];
    const maint = [
      { startsAt: new Date(base + 540_000), endsAt: new Date(base + 720_000) },
    ];

    const result = computeAvailabilityAndSla(checks, maint, 90);
    expect(result.totalEligibleChecks).toBe(4);
    expect(result.successfulEligibleChecks).toBe(3);
    expect(result.excludedMaintenanceChecks).toBe(1);
    expect(result.availabilityPercent).toBe(75);
    expect(result.errorBudget.allowedUnreliabilityPercent).toBe(10);
    expect(result.errorBudget.consumedUnreliabilityPercent).toBe(25);
    expect(result.errorBudget.exhausted).toBe(true);
  });

  it('enforces incident state machine transitions strictly', () => {
    expect(isValidIncidentTransition('open', 'acknowledged')).toBe(true);
    expect(isValidIncidentTransition('open', 'resolved')).toBe(true);
    expect(isValidIncidentTransition('open', 'suppressed')).toBe(true);
    expect(isValidIncidentTransition('open', 'monitoring')).toBe(false);
    expect(isValidIncidentTransition('resolved', 'reopened')).toBe(true);
    expect(isValidIncidentTransition('resolved', 'investigating')).toBe(false);
    expect(isValidIncidentTransition('monitoring', 'reopened')).toBe(true);
  });

  it('encodes and decodes pagination cursors and rejects tampered values', () => {
    const now = new Date('2026-06-01T12:00:00.000Z');
    const id = new mongoose.Types.ObjectId();
    const cursor = encodeCursor(now, id);
    const decoded = decodeCursor(cursor);
    expect(decoded.timestamp.toISOString()).toBe(now.toISOString());
    expect(decoded.id.toString()).toBe(id.toString());
    expect(() => decodeCursor('not-valid-cursor')).toThrow();
  });

  it('rejects QUEUE_DRIVER=memory in production and weak JWT secrets', () => {
    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        MONGODB_URI: 'mongodb://localhost/test',
        QUEUE_DRIVER: 'memory',
        ACCESS_TOKEN_SECRET: 'a'.repeat(40),
        REFRESH_TOKEN_SECRET: 'b'.repeat(40),
        COOKIE_SECURE: 'true',
      }),
    ).toThrow(/QUEUE_DRIVER=memory/);

    expect(() =>
      parseEnv({
        NODE_ENV: 'development',
        MONGODB_URI: 'mongodb://localhost/test',
        QUEUE_DRIVER: 'memory',
        ACCESS_TOKEN_SECRET: 'too-short',
        REFRESH_TOKEN_SECRET: 'b'.repeat(40),
      }),
    ).toThrow(/ACCESS_TOKEN_SECRET/);
  });
});
