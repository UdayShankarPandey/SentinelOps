# ADR-002: Metric Storage & Retention Strategy

- **Date:** 2026-12-31
- **Status:** Accepted

## Context
Telemetry (`metricSamples`, `healthChecks`) grows rapidly if unbounded, while assessment-scale deployments need predictable indexing, TTL expiration, and easy local testing.

## Decision
Use standard MongoDB collections with compound indexes (`{ organizationId, serviceId, metricName, timestamp: -1 }`), TTL expiration (`expiresAt`), and a downsampled `metricRollups` collection (5m buckets computed by the aggregation worker) plus scheduled retention cleanup.

## Alternatives Considered
- MongoDB time-series collections (viable for high-volume production; deferred because standard collections support simpler upsert/delete operations across standalone, replica set, and `mongodb-memory-server` test topologies).

## Consequences
Bounded disk usage via TTL + org retention policies, fast per-service range queries, and a documented migration path to time-series collections when ingestion throughput warrants it.
