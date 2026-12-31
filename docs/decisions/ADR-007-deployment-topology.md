# ADR-007: Deployment Topology

- **Date:** 2026-12-31
- **Status:** Accepted

## Context
SentinelOps needs a reproducible local topology and a low-friction cloud deployment path.

## Decision
Ship multi-stage non-root Docker images (`server.Dockerfile`, `worker.Dockerfile`, `client.Dockerfile` with Nginx reverse proxy) orchestrated by `docker-compose.yml` with health checks and named volumes for MongoDB and Redis on a private internal bridge network (`sentinelops_internal`).

## Consequences
Single-command reproducible local/VM deployment without exposing MongoDB or Redis publicly.
