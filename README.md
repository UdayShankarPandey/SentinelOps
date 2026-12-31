# SentinelOps

**Intelligent Operations & Incident Management Platform** — a production-minded, multi-tenant MERN + TypeScript engineering platform for service monitoring, explainable alert intelligence, deterministic incident correlation, lifecycle management, reliability analytics, and auditability.

> **Engineering Principle:** Simulated demo telemetry is always tagged `source="simulated"` and visually labelled `SIMULATED` with a workspace demo banner. It is never represented as live production infrastructure data.

## Architecture

```mermaid
flowchart LR
  Browser["React SPA (Vite + TS)"] -->|"REST /api/v1 (JWT + CSRF)"| API["Express API + Socket.IO"]
  Browser <-->|"Authenticated rooms org:{id} / user:{id}"| API
  Agent["External Test Agent"] -->|"POST /api/v1/ingest/metrics (X-Ingestion-Key)"| API
  API --> Mongo[(MongoDB)]
  API --> Redis[(Redis / BullMQ)]
  Redis --> Worker["Background Worker Process"]
  Worker -->|"SSRF-guarded HTTP probes"| Targets["Monitored HTTP Services"]
  Worker --> Mongo
  Worker -->|"Redis Pub/Sub"| API
```

Read more in [docs/architecture/overview.md](docs/architecture/overview.md) and the Architecture Decision Records in [docs/decisions/](docs/decisions/).

## Key Implemented Features

- **Identity & Multi-Tenancy:** Registration, login, logout, logout-all, password change, short-lived HS256 access JWTs (in-memory on client), rotating SHA-256-hashed refresh sessions (`HttpOnly` cookie + CSRF double-submit) with reuse-detection family revocation, organizations, memberships, and immediate role-change enforcement (`admin`, `sre`, `developer`, `viewer`).
- **Service Registry & SSRF-Safe Monitoring:** CRUD for HTTP services, protocol/private-IP/metadata/IPv4-mapped-IPv6 CIDR SSRF guards, pinned DNS lookup (rebinding mitigation), manual redirect hop revalidation (≤3 hops), strict timeout & 1 MiB byte cap, jittered scheduler, consecutive failure/recovery anti-flapping, cursor-paginated check history.
- **Metrics & Scoped Ingestion:** 7-metric catalogue (`availability_check`, `http_latency_ms`, `http_status_code`, `error_rate`, `cpu_percent`, `memory_percent`, `request_rate`), SHA-256-hashed per-service ingestion keys (plaintext shown once, rotation, revocation), timestamp skew checks, TTL + retention + 5m rollups, explicit `LIVE` / `INGESTED` / `SIMULATED` source filters.
- **Alert Intelligence & Correlation:** Static threshold (`M of N` samples), rolling baseline (`MAD`/`stddev` z-score with zero-dispersion floor), and multi-signal rules; missing/stale sample handling; rule test/preview endpoint; SHA-256 fingerprinting with partial unique active index for concurrent-worker deduplication; cooldown/recovery windows; suppression windows & hourly org quotas; deterministic 15-min correlation across `shared_service`, `dependency_path` (BFS ≤2 hops), `rule_family`, and `time_proximity`.
- **Incident Lifecycle & Postmortems:** Atomic `INC-XXXX` keys, enforced state machine (`open` → `acknowledged` → `investigating` → `monitoring` → `resolved` / `suppressed` / `reopened` with reason), developer ownership checks (assigned incidents only), immutable append-only `incidentEvents` timeline, blameless structured postmortem editor + action items, Markdown & JSON report export.
- **Realtime & Topology:** Authenticated Socket.IO with DB-verified `org:{orgId}` / `user:{userId}` room joins, immediate eviction on membership revocation, interactive SVG dependency topology with upstream/downstream impact inspection.
- **Reliability Analytics & Audit:** Documented, fixture-tested MTTA, MTTR, Availability (excluding maintenance windows), SLA compliance, Error Budget & burn rate; append-only `auditLogs` (blocked from updates/deletes); `/health/live`, `/health/ready`, and admin `/api/v1/system/metrics`.

## Technology Stack & Prerequisites

- **Primary:** Node.js ≥20, TypeScript 5.7, Express 4, MongoDB 7 + Mongoose 8, React 18 + Vite 6 + Tailwind CSS 3 + Recharts + TanStack Query 5
- **Infrastructure:** Redis 7 + BullMQ 5, Socket.IO 4, Docker & Docker Compose, GitHub Actions
- **Validation & Docs:** Zod, OpenAPI 3.1 + Swagger UI, Pino structured JSON logging
- **Testing:** Vitest, Supertest, React Testing Library, `mongodb-memory-server`

## Environment Setup

```bash
git clone https://github.com/UdayShankarPandey/SentinelOps.git
cd SentinelOps
cp .env.example .env
```

Generate strong secrets for `ACCESS_TOKEN_SECRET` and `REFRESH_TOKEN_SECRET`:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Never commit `.env` or real credentials. See [.env.example](.env.example) for every configuration variable.

## Repository Structure

```text
SentinelOps/
├── client/                  # React 18 + Vite + Tailwind + TanStack Query + Recharts SPA
│   └── src/
│       ├── app/             # Router, Auth, Org, and Socket.IO providers
│       ├── components/      # Reusable console primitives, badges, dialogs, topology SVG
│       ├── features/        # Overview, Observe, Respond, Analyze, Manage & Auth screens
│       ├── hooks/ lib/ types/ tests/
├── server/                  # Modular monolith Express API + separate worker process
│   └── src/
│       ├── config/          # Strict Zod env validation, MongoDB, Redis, Pino logger
│       ├── middleware/      # requestId, validate, CSRF, JWT auth, fresh DB tenant & RBAC
│       ├── modules/         # auth, organizations, memberships, services, dependencies,
│       │                    # metrics, alert-rules, alerts, incidents, suppressions,
│       │                    # on-call, notifications, audit, demo, health
│       ├── queues/          # BullMQ/Redis adapter + dev/test-only memory adapter
│       ├── workers/         # Health check, alert eval, aggregation/retention, notifications, scheduler
│       ├── sockets/         # Authenticated Socket.IO + Redis Pub/Sub bridge + room eviction
│       ├── shared/          # SSRF guards, constants, errors, responses, pagination, OpenAPI
│       ├── scripts/         # Idempotent simulated demo seed & dev:memory launcher
│       └── tests/           # Unit, integration, API, and Socket.IO test suites
├── infrastructure/          # Multi-stage Dockerfiles, Nginx config, deployment runbook
├── docs/                    # Architecture overview, OpenAPI 3.1 JSON, ADR-001..ADR-007
├── .github/workflows/       # GitHub Actions CI pipeline
├── docker-compose.yml       # Full MongoDB + Redis + API + Worker + Client stack
└── .env.example
```

## Local Execution Commands

### Option A — Full Docker Compose (MongoDB + Redis/BullMQ + API + Worker + Client)

```bash
docker compose up -d --build
docker compose exec api node server/dist/scripts/seed.js
```

- Frontend Console: `http://localhost:5173`
- API: `http://localhost:4000/api/v1`
- OpenAPI / Swagger UI: `http://localhost:4000/api/v1/docs`
- Probes: `http://localhost:4000/health/live`, `http://localhost:4000/health/ready`

### Option B — Local Node (with MongoDB & Redis already running)

```bash
npm install
npm run seed
npm run dev
```

### Option C — Zero-External-Infra Local Dev (no Docker/Mongo/Redis required)

For quick local evaluation on workstations without MongoDB or Redis installed, run:

```bash
npm install
npm run dev:memory
```

This launches `mongodb-memory-server` + an explicit `QUEUE_DRIVER=memory` adapter (**strictly forbidden when `NODE_ENV=production`**), runs the idempotent simulated demo seed, and starts the API, worker runtime, Socket.IO server, and Vite frontend.

## Seed / Demo Accounts (Non-Production Placeholder Data)

Running the seed creates two strictly isolated simulated demo organizations (`acme-demo` and `globex-demo`). Set `SEED_DEMO_PASSWORD` before running the seed script (for local evaluation only; never use real credentials):

| Email | Role | Organization |
|---|---|---|
| `admin@acme.sentinelops.local` | `admin` | `acme-demo` |
| `sre@acme.sentinelops.local` | `sre` | `acme-demo` |
| `dev@acme.sentinelops.local` | `developer` | `acme-demo` |
| `viewer@acme.sentinelops.local` | `viewer` | `acme-demo` |
| `admin@globex.sentinelops.local` | `admin` | `globex-demo` (Tenant B isolation check) |

All seeded metrics (including `cpu_percent`, `memory_percent`, `request_rate`) are tagged `source="simulated"`.

## API Documentation

- Interactive Swagger UI: `GET /api/v1/docs`
- Raw OpenAPI 3.1 JSON: `GET /api/v1/docs/openapi.json`

## Testing & Verification Commands

```bash
npm run lint
npm run typecheck
npm run test          # Server (unit, integration, API, sockets) + Client (component)
npm run build         # Builds server/dist and client/dist
```

Test suites cover SSRF CIDR/IPv6/metadata/DNS-rebinding/redirect/oversize guards, alert rule evaluators (static, rolling baseline, multi-signal, missing/stale, recovery), incident state machine, MTTA/MTTR/availability/SLO fixtures, auth rotation/reuse/revocation, RBAC & immediate role downgrade, cross-tenant negative tests, concurrent alert deduplication, notification failure isolation, Socket.IO room authorization/eviction, and React UI state/permission behavior.

Latest local verification snapshot:
- `npm run lint` (`--max-warnings=0`), `npm run typecheck`, `npm --workspace=server run build`, and `npm --workspace=client run build`: **passed**.
- Server suite (`npm run test:server`): **6/6 files, 19/19 tests passed**.
- Client component suite (`npm run test:client`): **1/1 file, 4/4 tests passed**.
- Live `dev:memory` smoke checks (API, worker heartbeat, Vite proxy, OpenAPI UI, incident ack/export, Tenant B `404`/`403` isolation, Socket.IO auth + `org:join`): **passed**.
- Note: `server` `dev:memory` and `seed` scripts compile with `tsc` and execute with `node dist/...` for compatibility across Node 20–26.

## Known Limitations

- **Agent host metrics:** `cpu_percent`, `memory_percent`, and `request_rate` are only populated when pushed via authenticated ingestion (`POST /api/v1/ingest/metrics`) or in clearly labelled simulated demo mode; SentinelOps does not install host agents automatically.
- **No automated remediation or ML anomaly claims:** Recommendations and correlation are deterministic and explainable; automated shell remediation, Kubernetes management, log warehouses, distributed tracing, and SSO/SAML are future roadmap items.
- **Email provider:** Default `EMAIL_PROVIDER_MODE=disabled` records in-app notifications with `emailStatus="skipped"`. Set `webhook` or `log` mode to exercise outbound delivery.
- **Dev memory queue:** `QUEUE_DRIVER=memory` is strictly for local dev/testing without Redis; production requires `QUEUE_DRIVER=bullmq` with Redis.
- **Transactions on standalone MongoDB:** Multi-document transactions run automatically when connected to a replica set/mongos; standalone deployments fall back to atomic single-document operations and partial unique indexes.
- **Deployment network egress:** Always pair application SSRF controls with VPC/firewall egress rules blocking RFC 1918 and cloud metadata ranges from worker containers.
