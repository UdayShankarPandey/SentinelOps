# SentinelOps Deployment & Operations Runbook

## Option 1 — Single Cloud VM with Docker Compose (Recommended for Assessment/Demo)
1. Provision a Linux VM (2 vCPU, 4 GB RAM) behind TLS reverse proxy (Caddy/Nginx/Cloudflare).
2. Configure firewall rules: expose ONLY `80/443`. Keep MongoDB (`27017`) and Redis (`6379`) strictly on the private Docker network (`sentinelops_internal`).
3. Copy `.env.example` to `.env`, set `NODE_ENV=production`, `COOKIE_SECURE=true`, strong 48-byte random `ACCESS_TOKEN_SECRET` / `REFRESH_TOKEN_SECRET`, exact `CLIENT_ORIGIN=https://your-domain.example`, and `ALLOW_PRIVATE_NETWORK_CHECKS=false`.
4. Run `docker compose up -d --build`.
5. Optionally seed simulated demo data: `docker compose exec api node server/dist/scripts/seed.js`.
6. Verify probes: `GET /health/live` (200) and `GET /health/ready` (200 with MongoDB + Redis + worker heartbeat).

## Option 2 — Managed PaaS / Split Hosting
- Frontend: static build (`client/dist`) on Vercel/Netlify/Cloudflare Pages.
- API & Worker: separate container/service deployments (API requires WebSocket support for Socket.IO; Worker requires persistent background runtime).
- Data: MongoDB Atlas (replica set recommended for multi-document transactions) + Managed Redis (Upstash/ElastiCache/Redis Cloud with TLS).

## Backup, Restore & Rollback
- MongoDB: scheduled `mongodump --archive --gzip` to encrypted object storage; test restore quarterly into a staging DB using `mongorestore`.
- Redis: AOF persistence enabled (`--appendonly yes`); queues are designed for safe idempotent re-enqueue if Redis resets.
- Rollback: deploy previous immutable image tag, verify `/health/ready`, monitor `/api/v1/system/metrics` (API error rate, queue depth, worker heartbeat).

## Egress Firewall Recommendations (SSRF Defense in Depth)
Application-level SSRF checks block loopback, private, link-local, metadata, and reserved IPs with pinned DNS lookup and manual redirect revalidation. Pair with **host/VPC egress firewall rules** denying outbound traffic from the `worker` container to RFC 1918 subnets, `169.254.169.254`, and the Docker metadata network.
