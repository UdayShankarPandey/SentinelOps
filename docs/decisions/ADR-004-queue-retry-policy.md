# ADR-004: Queue Architecture & Retry Policy

- **Date:** 2026-12-31
- **Status:** Accepted

## Context
Background health checks, alert evaluations, notifications, and retention must survive worker restarts and transient failures without creating duplicate alerts or incidents.

## Decision
Use Redis + BullMQ (`QUEUE_DRIVER=bullmq`) in Docker/production with exponential backoff retries (`attempts: 2-3`), deterministic `jobId` buckets, bounded concurrency, and idempotent MongoDB handlers (unique sparse `jobId` on `healthChecks`, `lastEvaluatedWindowKey` + unique active fingerprint on `alerts`). For environments without Redis during development/testing only, provide an explicit `QUEUE_DRIVER=memory` adapter forbidden by Zod validation when `NODE_ENV=production`.

## Consequences
Safe retries, no silent data loss, and honest runtime driver reporting in `/health/ready` and `/api/v1/system/metrics`.
