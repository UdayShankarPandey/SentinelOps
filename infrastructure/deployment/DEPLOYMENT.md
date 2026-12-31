# SentinelOps Deployment & Operations Runbook

## Option 1 — Single Cloud VM with Docker Compose (Recommended for Assessment/Demo)
1. Provision a Linux VM (2 vCPU, 4 GB RAM) behind TLS reverse proxy (Caddy/Nginx/Cloudflare).
2. Configure firewall rules: expose ONLY `80/443`. Keep MongoDB (`27017`) and Redis (`6379`) strictly on the private Docker network (`sentinelops_internal`).
3. Copy `.env.example` to `.env`, set `NODE_ENV=production`, `COOKIE_SECURE=true`, strong 48-byte random `ACCESS_TOKEN_SECRET` / `REFRESH_TOKEN_SECRET`, exact `CLIENT_ORIGIN=https://your-domain.example`, and `ALLOW_PRIVATE_NETWORK_CHECKS=false`.
4. Run `docker compose up -d --build`.
5. Optionally seed simulated demo data: `docker compose exec api node server/dist/scripts/seed.js`.
6. Verify probes: `GET /health/live` (200) and `GET /health/ready` (200 with MongoDB + Redis + worker heartbeat).

## Option 2 — Render (API + Worker) + Vercel (Frontend)
1. **MongoDB Atlas & Upstash Redis:** Ensure your Atlas Network Access allows Render outbound IPs (or temporary restricted VPC/allowlist per your plan). Copy the TLS `rediss://` URL from Upstash.
2. **Render Blueprint:** Connect the GitHub repo on Render and apply [render.yaml](../../render.yaml). It creates two services:
   - `sentinelops-api` (`web`, `node server/dist/server.js`, health check `/health/live`)
   - `sentinelops-worker` (`worker`, `node server/dist/workers/index.js`)
   - Fill in `MONGODB_URI`, `REDIS_URL`, `APP_BASE_URL` (`https://sentinelops-api.onrender.com`), `CLIENT_ORIGIN` (`https://<your-app>.vercel.app`), and share identical `ACCESS_TOKEN_SECRET` / `REFRESH_TOKEN_SECRET` between API & worker (env validation enforces ≥32 chars).
   - Note: `NODE_ENV=production`, `COOKIE_SECURE=true`, `COOKIE_SAME_SITE=none`, `QUEUE_DRIVER=bullmq`, `ALLOW_PRIVATE_NETWORK_CHECKS=false`.
3. **Vercel Frontend:** Import the repo on Vercel with **Root Directory = `client`**. Vercel reads [client/vercel.json](../../client/vercel.json) for SPA rewrites and security headers. Set build-time env vars:
   - `VITE_API_BASE_URL=https://<your-render-api>.onrender.com/api/v1`
   - `VITE_SOCKET_URL=https://<your-render-api>.onrender.com`
4. **Update `CLIENT_ORIGIN` on Render** to match your final Vercel production URL (no trailing slash). Also re-deploy API if changed.
5. **Important Cross-Domain Note:** Cross-domain refresh cookies (`*.vercel.app` ↔ `*.onrender.com`) require `COOKIE_SECURE=true` and `COOKIE_SAME_SITE=none`. Safari/strict privacy modes that block third-party cookies may require mapping API and frontend onto subdomains of the same custom domain (e.g. `app.yourdomain.com` + `api.yourdomain.com` with `COOKIE_SAME_SITE=lax`)!
6. **Upstash Quota Note:** BullMQ workers poll Redis continuously; monitor Upstash command usage if running on the free tier.

## Backup, Restore & Rollback
- MongoDB: scheduled `mongodump --archive --gzip` to encrypted object storage; test restore quarterly into a staging DB using `mongorestore`.
- Redis: AOF persistence enabled (`--appendonly yes`); queues are designed for safe idempotent re-enqueue if Redis resets.
- Rollback: deploy previous immutable image tag, verify `/health/ready`, monitor `/api/v1/system/metrics` (API error rate, queue depth, worker heartbeat).

## Egress Firewall Recommendations (SSRF Defense in Depth)
Application-level SSRF checks block loopback, private, link-local, metadata, and reserved IPs with pinned DNS lookup and manual redirect revalidation. Pair with **host/VPC egress firewall rules** denying outbound traffic from the `worker` container to RFC 1918 subnets, `169.254.169.254`, and the Docker metadata network.
