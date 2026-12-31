<div align="center">

<a href="https://github.com/UdayShankarPandey/SentinelOps">
  <img src="docs/assets/banner.svg" alt="SentinelOps — Intelligent Operations & Incident Management Platform" width="100%" />
</a>

<br />

<p>
  <strong>Convert scattered service-health signals into actionable, traceable incidents</strong><br />
  with deterministic alert intelligence, dependency impact context, immutable timelines, and measurable reliability outcomes.
</p>

<p>
  <img src="https://img.shields.io/badge/TypeScript-5.7-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/React-18-20232A?style=for-the-badge&logo=react&logoColor=61DAFB" alt="React" />
  <img src="https://img.shields.io/badge/Express-4-0F172A?style=for-the-badge&logo=express&logoColor=white" alt="Express" />
  <img src="https://img.shields.io/badge/MongoDB-7-023430?style=for-the-badge&logo=mongodb&logoColor=00ED64" alt="MongoDB" />
  <img src="https://img.shields.io/badge/Redis_%2B_BullMQ-DC382D?style=for-the-badge&logo=redis&logoColor=white" alt="Redis and BullMQ" />
  <img src="https://img.shields.io/badge/Socket.IO-4-010101?style=for-the-badge&logo=socket.io&logoColor=white" alt="Socket.IO" />
  <img src="https://img.shields.io/badge/Docker-Compose-2496ED?style=for-the-badge&logo=docker&logoColor=white" alt="Docker Compose" />
  <img src="https://img.shields.io/badge/OpenAPI-3.1-6BA539?style=for-the-badge&logo=openapiinitiative&logoColor=white" alt="OpenAPI 3.1" />
</p>

<p>
  <a href="#architecture"><strong>Architecture</strong></a> &nbsp;·&nbsp;
  <a href="#platform-capabilities"><strong>Features</strong></a> &nbsp;·&nbsp;
  <a href="#console-screens"><strong>Screens</strong></a> &nbsp;·&nbsp;
  <a href="#quick-start"><strong>Quick Start</strong></a> &nbsp;·&nbsp;
  <a href="#deployment"><strong>Deploy</strong></a> &nbsp;·&nbsp;
  <a href="#verification-snapshot"><strong>Tests</strong></a> &nbsp;·&nbsp;
  <a href="#documentation--adrs"><strong>Docs</strong></a> &nbsp;·&nbsp;
  <a href="#code0-usage-experience"><strong>Code0</strong></a>
</p>

</div>

---

> [!IMPORTANT]
> **Engineering Principle — Explainable & Honest by Default:** SentinelOps prioritizes deterministic, traceable operations engineering (static thresholds, rolling MAD/stddev baselines, deduplication, and graph/time-window correlation). Any simulated demo telemetry is explicitly tagged `source="simulated"` and visually labelled **`SIMULATED`** with a workspace banner — never represented as live production infrastructure data.

<br />

<table>
  <tr>
    <td width="25%" valign="top">
      <h3>Multi-Tenant Security</h3>
      <p>Strict <code>organizationId</code> isolation resolved fresh from MongoDB on every request and Socket.IO join. Immediate role downgrade enforcement across REST and realtime.</p>
    </td>
    <td width="25%" valign="top">
      <h3>SSRF-Safe Probes</h3>
      <p>Protocol checks, private/loopback/metadata/IPv6-mapped CIDR blocking, DNS IP pinning, manual redirect revalidation (≤3 hops), timeouts &amp; 1 MiB byte caps.</p>
    </td>
    <td width="25%" valign="top">
      <h3>Alert Intelligence</h3>
      <p>Static (<code>M of N</code>), rolling baseline (MAD/stddev), and multi-signal rules. SHA-256 active-fingerprint unique index eliminates duplicate alert storms under concurrent workers.</p>
    </td>
    <td width="25%" valign="top">
      <h3>Incident &amp; SLO Lifecycle</h3>
      <p>Enforced state machine, atomic <code>INC-XXXX</code> keys, append-only timelines, blameless postmortems, Markdown/JSON export, MTTA/MTTR, SLA &amp; error budget tracking.</p>
    </td>
  </tr>
</table>

---

## Architecture

SentinelOps is structured as a **modular monolith Express API** paired with a **separate background worker process**, **Socket.IO realtime layer**, **MongoDB/Mongoose persistence**, and **Redis/BullMQ queues**.

```mermaid
flowchart LR
  subgraph Client["Frontend (React 18 + Vite + TS)"]
    SPA["Operations Console SPA<br/>TanStack Query · Recharts · Tailwind"]
  end

  subgraph Edge["API & Realtime (Express 4 + Socket.IO)"]
    API["REST /api/v1<br/>JWT · CSRF · Zod · RBAC"]
    WS["Socket.IO Server<br/>org:{id} · user:{id}"]
  end

  subgraph Async["Background Processing"]
    Queue[("Redis / BullMQ<br/>4 Queues")]
    Worker["Worker Runtime<br/>Checks · Eval · Rollups · Notify"]
  end

  DB[("MongoDB 7<br/>Tenant-Scoped Collections")]
  Agent["External Test Agent<br/>X-Ingestion-Key"]
  Targets["Monitored HTTP Services"]

  SPA -->|"REST + Bearer JWT + HttpOnly Refresh"| API
  SPA <-->|"Authenticated WebSocket"| WS
  Agent -->|"POST /api/v1/ingest/metrics"| API
  API --> DB
  API --> Queue
  Queue --> Worker
  Worker -->|"SSRF-guarded probes"| Targets
  Worker --> DB
  Worker -->|"Redis Pub/Sub"| WS
```

<div align="center">
  <sub>Request pipeline: <code>requestId → Helmet/CORS/rate-limit → Zod → JWT → DB membership → RBAC/ownership → service → normalized envelope</code></sub>
</div>

---

## Platform Capabilities

<table>
  <tr>
    <td width="50%" valign="top">
      <h4>Identity, Auth &amp; Tenancy</h4>
      <ul>
        <li>Register, login, logout, logout-all, and password change (revokes all sessions).</li>
        <li>Short-lived HS256 access JWTs kept <strong>in memory only</strong> on the client.</li>
        <li>Rotating SHA-256-hashed refresh sessions (<code>HttpOnly</code> cookie + <code>Origin</code> + double-submit <code>X-CSRF-Token</code>) with <strong>token reuse detection</strong>.</li>
        <li>Four org roles: <code>admin</code>, <code>sre</code>, <code>developer</code> (assigned incidents only), <code>viewer</code> (read-only).</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h4>Service Registry &amp; Telemetry Pipeline</h4>
      <ul>
        <li>HTTP service registration, enable/pause, manual <code>check-now</code>, and jittered scheduler.</li>
        <li>Consecutive failure/recovery thresholds prevent status flapping.</li>
        <li>7-metric catalogue: <code>availability_check</code>, <code>http_latency_ms</code>, <code>http_status_code</code>, <code>error_rate</code>, <code>cpu_percent</code>, <code>memory_percent</code>, <code>request_rate</code>.</li>
        <li>Per-service SHA-256-hashed ingestion keys (shown once), rotation, revocation, clock-skew checks, 5m rollups, and TTL retention.</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h4>Alert Detection &amp; Correlation Engine</h4>
      <ul>
        <li><strong>Static threshold:</strong> <code>M of N</code> sample breach evaluation.</li>
        <li><strong>Rolling baseline:</strong> MAD or stddev z-score with zero-dispersion guard.</li>
        <li><strong>Multi-signal:</strong> Combine independent symptoms with <code>all</code>/<code>any</code> logic.</li>
        <li>Missing/stale sample awareness + dry-run <strong>Rule Preview</strong> endpoint.</li>
        <li>15-minute deterministic correlation across <code>shared_service</code>, <code>dependency_path</code> (BFS ≤2 hops), <code>rule_family</code>, and <code>time_proximity</code>.</li>
        <li>Cooldown windows, suppression windows, and hourly per-org alert quotas.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h4>Incident Response, Analytics &amp; Audit</h4>
      <ul>
        <li>Strict state machine: <code>open → acknowledged → investigating → monitoring → resolved</code> (plus <code>suppressed</code> &amp; <code>reopened</code> with required reason).</li>
        <li>Immutable append-only <code>incidentEvents</code> timeline &amp; <code>auditLogs</code> (mutation hooks reject updates/deletes).</li>
        <li>Blameless postmortem editor with action items + downloadable <strong>Markdown / JSON</strong> export.</li>
        <li>Decoupled notification worker so email/webhook failures never roll back incidents.</li>
        <li>Interactive SVG dependency topology with upstream/downstream impact inspection.</li>
        <li>Probes &amp; observability: <code>/health/live</code>, <code>/health/ready</code>, and admin <code>/api/v1/system/metrics</code>.</li>
      </ul>
    </td>
  </tr>
</table>

---

## Console Screens

A restrained dark operations console built with **Tailwind CSS**, **Recharts**, **TanStack Query**, and accessible icon+text badges (never relying on color alone).

| Group | Route | What You Can Do |
|---|---|---|
| **Overview** | `/` | Command Center KPIs, 24h latency trend, active incidents & alerts, live stream indicator, demo banner |
| **Observe** | `/services`, `/services/:id` | Register/filter services, trigger immediate checks, inspect check history, latency chart & impact |
| **Observe** | `/topology`, `/metrics` | Interactive SVG dependency graph with blast-radius highlight; multi-service metric explorer & source filter |
| **Respond** | `/alerts`, `/incidents`, `/incidents/:id` | Deduplicated alert groups, incident state transitions, rationale, immutable timeline, postmortem & export |
| **Respond** | `/on-call` | Escalation policies and alert suppression / maintenance windows |
| **Analyze** | `/analytics/reliability`, `/analytics/slo`, `/analytics/postmortems` | MTTA, MTTR, availability, SLA compliance, error budget burn rates & postmortem index |
| **Manage** | `/manage/team`, `/manage/integrations` | Member invites, immediate role updates, per-service hashed ingestion keys |
| **Manage** | `/manage/alert-rules`, `/manage/audit-logs`, `/manage/settings` | Create/preview rules, append-only audit explorer, retention/quotas, demo generator & system health |

---

## Quick Start

### Prerequisites
- **Node.js ≥ 20** and **npm**
- **MongoDB 7** and **Redis 7** *(or Docker — or use zero-infra Option C below)*

```bash
git clone https://github.com/UdayShankarPandey/SentinelOps.git
cd SentinelOps
cp .env.example .env
```

Generate two strong secrets for `ACCESS_TOKEN_SECRET` and `REFRESH_TOKEN_SECRET`:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

<table>
  <tr>
    <th align="left">Option A — Docker Compose (Full Stack)</th>
    <th align="left">Option B — Local Node + MongoDB &amp; Redis</th>
    <th align="left">Option C — Zero-Infra Local Evaluation</th>
  </tr>
  <tr>
    <td valign="top">
<pre lang="bash">docker compose up -d --build
# Optional simulated demo data:
docker compose exec api \
  node server/dist/scripts/seed.js</pre>
      <sub>Runs MongoDB, Redis, API, Worker &amp; Nginx Client with healthchecks.</sub>
    </td>
    <td valign="top">
<pre lang="bash">npm install
npm run seed   # optional
npm run dev</pre>
      <sub>Starts API, separate Worker, and Vite dev server concurrently.</sub>
    </td>
    <td valign="top">
<pre lang="bash">npm install
npm run dev:memory</pre>
      <sub>Boots <code>mongodb-memory-server</code> + dev-only memory queue (forbidden in <code>production</code>) + seeded demo data.</sub>
    </td>
  </tr>
</table>

| Service | Local URL |
|---|---|
| Operations Console (UI) | `http://localhost:5173` |
| REST API (v1) | `http://localhost:4000/api/v1` |
| Interactive OpenAPI / Swagger UI | `http://localhost:4000/api/v1/docs` |
| Liveness / Readiness Probes | `http://localhost:4000/health/live` · `http://localhost:4000/health/ready` |

---

## Deployment

SentinelOps ships turnkey deployment configs for both **Render + Vercel** and **Docker Compose on a Linux VM** (full runbook in [DEPLOYMENT.md](infrastructure/deployment/DEPLOYMENT.md)):

| Target | Files | Services |
|---|---|---|
| **Render (Backend)** | [`render.yaml`](render.yaml) | `sentinelops-api` (`web`, `/health/live`) + `sentinelops-worker` (`worker`, `QUEUE_DRIVER=bullmq`) |
| **Vercel (Frontend)** | [`client/vercel.json`](client/vercel.json) | Vite SPA with root dir `client`, SPA rewrites & security headers |
| **Docker / Cloud VM** | [`docker-compose.yml`](docker-compose.yml) | Multi-stage non-root images + Nginx reverse proxy on private internal bridge |

> [!TIP]
> Cross-domain `*.vercel.app` ↔ `*.onrender.com` deployments require `COOKIE_SECURE=true` and `COOKIE_SAME_SITE=none`. On strict browsers that block third-party cookies (e.g., Safari ITP), place frontend and API on subdomains of a single custom domain (`app.yourdomain.com` + `api.yourdomain.com`) with `COOKIE_SAME_SITE=lax`.

---

## Verification Snapshot

Run the full quality gate locally (mirrored in GitHub Actions [`.github/workflows/ci.yml`](.github/workflows/ci.yml)):

```bash
npm run lint        # ESLint (--max-warnings=0)
npm run typecheck   # TypeScript strict check (server + client)
npm run test        # Vitest server + React Testing Library client suites
npm run build       # tsc server build + Vite production bundle
```

| Check | Result | Scope |
|---|---|---|
| ESLint (`--max-warnings=0`) | **Passing** | Server & client TypeScript/React rules |
| TypeScript & Vite builds | **Passing** | Strict `tsc` (`server`) + chunked Vite build (`client`) |
| Server test suite | **6/6 files · 19/19 passed** | SSRF guards, alert evaluators, analytics/SLO fixtures, state machine, auth rotation/reuse, RBAC & immediate role downgrade, cross-tenant isolation, concurrent alert dedupe, audit immutability, ingestion keys, notification failure isolation, Socket.IO room auth/eviction |
| Client component suite | **1/1 file · 4/4 passed** | Viewer disabled controls, SRE actions, error/empty states, `SIMULATED` vs `LIVE` badges |
| Production Atlas + Upstash smoke check | **Passing** | `NODE_ENV=production` Express + `rate-limit-redis` + Socket.IO Redis Pub/Sub + 4 BullMQ queues (`/health/live` & `/health/ready` → `200`) |

---

## Documentation & ADRs

<details>
<summary><strong>Repository Structure</strong></summary>

```text
SentinelOps/
├── client/                  # React 18 + Vite + Tailwind + TanStack Query + Recharts SPA
│   ├── vercel.json          # SPA rewrite & security headers for Vercel
│   └── src/
│       ├── app/             # Router, Auth, Org, and Socket.IO providers
│       ├── components/      # Reusable console primitives, badges, dialogs, topology SVG
│       ├── features/        # Overview, Observe, Respond, Analyze, Manage & Auth screens
│       └── hooks/ lib/ types/ tests/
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
├── docs/                    # Architecture overview, OpenAPI 3.1 JSON, SVG banner, ADRs
├── .github/workflows/       # GitHub Actions CI pipeline
├── docker-compose.yml       # Full MongoDB + Redis + API + Worker + Client stack
├── render.yaml              # Render Blueprint (API web service + background worker)
└── .env.example
```

</details>

<details>
<summary><strong>Environment Variables (from <code>.env.example</code>)</strong></summary>

- **Required connections & URLs:** `NODE_ENV`, `PORT`, `APP_BASE_URL`, `CLIENT_ORIGIN`, `MONGODB_URI`, `QUEUE_DRIVER` (`bullmq` in prod), `REDIS_URL`
- **Required secrets (≥32 chars):** `ACCESS_TOKEN_SECRET`, `REFRESH_TOKEN_SECRET`
- **Frontend (Vite build-time):** `VITE_API_BASE_URL`, `VITE_SOCKET_URL`, `VITE_SHOW_DEMO_HINT` (`false` by default)
- **Cookies & security:** `COOKIE_SECURE` (`true` on HTTPS), `COOKIE_SAME_SITE` (`lax` / `none`), `ALLOW_PRIVATE_NETWORK_CHECKS=false`
- **Optional email notifications:** `EMAIL_PROVIDER_MODE` (`disabled` \| `log` \| `webhook`), `EMAIL_PROVIDER_FROM`, `EMAIL_PROVIDER_WEBHOOK_URL`, `EMAIL_PROVIDER_API_KEY`
- **Optional seed:** `SEED_DEMO_PASSWORD` (used only by `npm run seed` / `dev:memory`)

</details>

<details>
<summary><strong>Seeded Simulated Demo Accounts (Non-Production)</strong></summary>

Set `SEED_DEMO_PASSWORD` before running `npm run seed` (or `SEED_DEMO_PASSWORD="..." node server/dist/scripts/seed.js`). Never use the local fallback password on a public deployment. All seeded metrics (including `cpu_percent`, `memory_percent`, `request_rate`) are tagged `source="simulated"`.

| Email | Role | Organization |
|---|---|---|
| `admin@acme.sentinelops.local` | `admin` | `acme-demo` |
| `sre@acme.sentinelops.local` | `sre` | `acme-demo` |
| `dev@acme.sentinelops.local` | `developer` | `acme-demo` |
| `viewer@acme.sentinelops.local` | `viewer` | `acme-demo` |
| `admin@globex.sentinelops.local` | `admin` | `globex-demo` *(Tenant B isolation check)* |

The login-screen demo hint box is hidden by default unless `VITE_SHOW_DEMO_HINT=true`.

</details>

<details>
<summary><strong>Reliability Metric Definitions</strong></summary>

| Metric | Formula |
|---|---|
| **MTTA** | `average(acknowledgedAt - openedAt)` for incidents with both valid timestamps where `acknowledgedAt >= openedAt` |
| **MTTR** | `average(resolvedAt - openedAt)` for resolved incidents where `resolvedAt >= openedAt` |
| **Availability** | `(successful eligible checks / total eligible checks) × 100`, excluding configured maintenance windows |
| **SLA Compliance** | Eligible 5-minute windows meeting configured SLO objective / total eligible windows × 100 |
| **Error Budget** | `allowed = 100 - sloTargetPercent`; tracks consumed unreliability, remaining %, and burn rate |

</details>

<details>
<summary><strong>Architecture Decision Records &amp; API Spec</strong></summary>

- [Architecture Overview](docs/architecture/overview.md)
- [OpenAPI 3.1 Specification (`docs/api/openapi.json`)](docs/api/openapi.json) — 44 documented routes
- [ADR-001 — Modular Monolith + Separate Worker](docs/decisions/ADR-001-modular-monolith.md)
- [ADR-002 — Metric Storage &amp; Retention](docs/decisions/ADR-002-metric-storage.md)
- [ADR-003 — Short-Lived JWT &amp; Rotating Refresh Sessions](docs/decisions/ADR-003-refresh-token-strategy.md)
- [ADR-004 — Queue Architecture &amp; Retry Policy](docs/decisions/ADR-004-queue-retry-policy.md)
- [ADR-005 — Alert Fingerprinting &amp; Active Deduplication](docs/decisions/ADR-005-alert-fingerprinting.md)
- [ADR-006 — Tenant Scoping &amp; Optional Transactions](docs/decisions/ADR-006-tenant-scoping.md)
- [ADR-007 — Deployment Topology](docs/decisions/ADR-007-deployment-topology.md)

</details>

---

## Code0 Usage Experience

During the development of **SentinelOps**, I used the **Code0 (`frigga.code0`)** VS Code extension across core backend, database, security, and frontend workflows. Below are five specific development activities where Code0 was utilized:

### 1. Project Architecture & Modular Backend Scaffolding
- **How Code0 Helped:** Generated the initial Express.js and Node.js modular monolith hierarchy (`server/src/config/`, `middleware/`, `modules/`, `queues/`, `workers/`, `sockets/`, and `shared/`) along with standardized `/api/v1` routing templates and centralized error-handling middleware.
- **What I Independently Verified:** Audited route-to-service bindings across each domain module, verified HTTP status codes across success and failure paths, and checked that asynchronous handlers properly forwarded errors via `next(err)` to the centralized error middleware without unhandled promise rejections.
- **Final Outcome:** Established a clean, decoupled backend architecture that kept business rules separated from transport routing and made subsequent module additions straightforward.

### 2. Authentication, JWT Lifecycle & Cross-Origin Cookie Security
- **How Code0 Helped:** Assisted in structuring the authentication flow (`/api/v1/auth/register`, `/api/v1/auth/login`, `/api/v1/auth/refresh`, `/api/v1/auth/logout`), including short-lived HS256 access JWT signing, rotating SHA-256-hashed refresh sessions, `bcryptjs` password hashing, and `HttpOnly` cookie configuration.
- **What I Independently Verified:** Tested token expiry, refresh rotation, reuse detection, logout revocation, and cross-domain cookie attributes (`COOKIE_SECURE=true`, `COOKIE_SAME_SITE=none`, matching `clearCookie` options, and double-submit `X-CSRF-Token`) between the Vercel frontend and Render backend, and manually verified route mounting under `/api/v1/auth` to prevent path mismatches.
- **Final Outcome:** Delivered a functional, cross-origin authentication system supporting persistent sessions and protected REST/Socket.IO endpoints in both local and deployed environments.

### 3. MongoDB Data Modeling & Redis Queue / Cache Integration
- **How Code0 Helped:** Drafted Mongoose schemas with validation constraints, compound indexes, partial unique indexes (such as active alert fingerprint deduplication), append-only hooks (`auditLogs`, `incidentEvents`), and Redis/BullMQ connection and queue adapter helpers.
- **What I Independently Verified:** Checked schema field types, required validators, and index creation against MongoDB Atlas (verifying replica-set transaction support), and tested TLS Redis (`rediss://`) connectivity and BullMQ queue boot against Upstash Redis alongside the explicit dev/test-only memory queue adapter when `MONGODB_URI` and `REDIS_URL` are not running locally.
- **Final Outcome:** Achieved reliable tenant-scoped persistence, idempotent background processing, and predictable connection handling across local and cloud environments.

### 4. Request Validation & Edge-Case Error Handling
- **How Code0 Helped:** Proposed Zod input validation rules for incoming payloads, route params, and query strings covering malformed IDs, missing required fields, semantic constraints (such as `intervalSeconds >= 30`), duplicate records, and unauthorized access attempts.
- **What I Independently Verified:** Tested malformed JSON bodies (`400`), invalid 24-hex ObjectIds (`400`/`404`), duplicate unique keys (`409`), semantic validation failures (`422`), expired tokens (`401`), and RBAC/cross-tenant denials (`403`/`404`) via automated Vitest + Supertest checks to confirm normalized JSON error envelopes with `requestId` rather than raw stack traces.
- **Final Outcome:** Hardened API endpoints against invalid client inputs and ensured predictable error contracts for the React UI.

### 5. React Frontend API Integration & Environment Configuration
- **How Code0 Helped:** Helped wire React components to the backend REST API using a centralized API client (`client/src/lib/apiClient.ts`) with build-time frontend URLs (`VITE_API_BASE_URL`, `VITE_SOCKET_URL`) paired with backend origin settings (`CLIENT_ORIGIN`, `APP_BASE_URL`), loading/empty/error states, and toast notifications.
- **What I Independently Verified:** Verified end-to-end flows (registration, login, single-flight refresh, CRUD operations, Socket.IO room authorization, and cross-domain CORS preflight/cookie headers) across local development and the Render + Vercel deployment configuration, including gating the local demo seed hint behind `VITE_SHOW_DEMO_HINT=true`.
- **Final Outcome:** Completed a responsive, end-to-end MERN + TypeScript console with clean communication between the React client and Express/MongoDB/Redis backend.

---

## Known Limitations & Roadmap

**Current limitations (transparent by design):**
- `cpu_percent`, `memory_percent`, and `request_rate` only populate via authenticated ingestion (`POST /api/v1/ingest/metrics`) or clearly labelled simulated demo data — no host agent auto-installer is included.
- Recommendations and correlation are strictly deterministic; no ML anomaly claims or automated shell remediation exist in v1.
- Email defaults to `EMAIL_PROVIDER_MODE=disabled` (in-app + Socket.IO notifications only) until configured with `webhook` or `log` mode.
- `QUEUE_DRIVER=memory` is strictly for local dev/tests; production requires Redis + `QUEUE_DRIVER=bullmq`. Note that BullMQ continuously polls Redis, which counts toward serverless Redis command quotas (e.g., Upstash free tier).
- Always pair app-level SSRF guards with VPC/firewall egress rules blocking RFC 1918 and cloud metadata ranges from worker containers.
- Multi-document transactions engage automatically on replica sets / Atlas / mongos; standalone MongoDB falls back to atomic single-document operations and partial unique indexes.
- Note for Node 20–26: `dev:memory` and `seed` compile with `tsc` and execute with `node dist/...`.

**Future roadmap:**
- OpenTelemetry ingestion &amp; trace correlation
- Kubernetes cluster/workload monitoring integration &amp; external log links
- On-call rotation schedules, escalation integrations &amp; human-approved runbooks
- AI-assisted incident summaries with strict evidence citations
- Enterprise SSO/SAML, multi-region HA &amp; labelled-dataset anomaly evaluation

---

<div align="center">
  <sub>Built to Blueprint v1.0 · <a href="https://github.com/UdayShankarPandey/SentinelOps">SentinelOps on GitHub</a> · Keep secrets out of Git</sub>
</div>
