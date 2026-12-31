# ADR-001: Modular Monolith API + Separate Worker Process

- **Date:** 2026-12-31
- **Status:** Accepted

## Context
SentinelOps requires clear domain boundaries (auth, tenancy, services, metrics, alerts, incidents, audit) without premature operational complexity from distributed microservices.

## Decision
Implement a single modular monolith Express API with domain modules under `server/src/modules/`, plus a separate Node worker process (`server/src/workers/index.ts`) communicating via Redis/BullMQ queues and Redis Pub/Sub for Socket.IO forwarding.

## Alternatives Considered
- Full microservices (rejected: excessive deployment, tracing, and consistency overhead for v1).
- Single process running HTTP + workers together (rejected: outbound health checks and aggregation ticks could contend with API latency; separate entrypoint keeps scaling independent).

## Consequences
Clear boundaries and simple local Docker Compose setup, with an easy extraction path for workers or alert evaluation if measured scale justifies it.
