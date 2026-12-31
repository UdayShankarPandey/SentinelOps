# SentinelOps Architecture Overview

SentinelOps uses a **modular monolith API** (`server/src/app.ts`) paired with a **separate background worker runtime** (`server/src/workers/index.ts`), **Socket.IO realtime server** (`server/src/sockets/index.ts`), **MongoDB/Mongoose** persistence, and **Redis/BullMQ** job queues.

## Request Lifecycle
`HTTP → requestId → Helmet/CORS/rate-limit → Zod validation → JWT auth → DB membership resolution (tenant) → RBAC/ownership check → domain service → repository/Mongoose → normalized JSON envelope (centralized error handler on failure)`

## Background Monitoring Pipeline
1. Scheduler finds due services (`enabled: true, nextCheckAt <= now`) and advances `nextCheckAt` with jitter (±10%) using a deterministic bucket `jobId`.
2. Worker performs bounded HTTP probe via `performSafeHttpCheck` (protocol restriction, private/metadata CIDR blocking, DNS pinning to prevent rebinding, manual redirect revalidation up to 3 hops, strict timeout & 1 MiB byte cap).
3. Result persists idempotently into `healthChecks` (unique sparse index on `{ organizationId, jobId }`).
4. Consecutive failure/recovery counters guard against status flapping.
5. Derived metrics (`availability_check`, `http_latency_ms`, `http_status_code`, rolling 15m `error_rate`) write to `metricSamples`.
6. Alert evaluation job runs idempotently against enabled org rules (`static_threshold`, `rolling_baseline`, `multi_signal`).
7. Breaches atomically upsert active alerts using partial unique index `{ organizationId, fingerprint }` where `isActive: true`.
8. Deterministic time-window correlation attaches alerts to existing incidents (`shared_service`, `dependency_path`, `rule_family`, `time_proximity`) or opens a new incident with atomic `INC-XXXX` key.
9. Notifications enqueue onto a decoupled queue; email/provider failures never roll back alert or incident persistence.
10. Separate worker emits realtime updates over Redis Pub/Sub (`sentinelops:realtime`) which the API forwards strictly to verified `org:{orgId}` and `user:{userId}` Socket.IO rooms.

## Multi-Tenancy Guarantees
- Every tenant-owned collection requires `organizationId`.
- Active organization membership and role are queried fresh from MongoDB on every HTTP request and Socket.IO `org:join`.
- Cross-tenant resource lookups return `404` to prevent resource enumeration; insufficient role/ownership returns `403`.
- Audit logs (`auditLogs`) and incident timelines (`incidentEvents`) are append-only via Mongoose mutation-blocking hooks.
