# ADR-005: Alert Fingerprinting & Active Deduplication

- **Date:** 2026-12-31
- **Status:** Accepted

## Context
Concurrent workers or repeated health check failures must never flood engineers with duplicate active alerts for the same symptom.

## Decision
Compute a deterministic SHA-256 fingerprint from `{ organizationId, ruleId, serviceId, sortedGroupingLabels }`. Enforce uniqueness at the MongoDB storage layer using a partial unique index on `{ organizationId: 1, fingerprint: 1 }` with `partialFilterExpression: { isActive: true }`. Concurrent `E11000` insert races fall back to atomic `findOneAndUpdate` incrementing `occurrenceCount` and updating `lastSeenAt` while preserving `firstSeenAt`.

## Consequences
Historical resolved alerts remain queryable under the same fingerprint while guaranteeing at most one active alert per rule/service/label group even under concurrent workers.
