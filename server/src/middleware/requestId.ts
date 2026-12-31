import { NextFunction, Request, Response } from 'express';
import crypto from 'node:crypto';

interface ApiMetricsState {
  totalRequests: number;
  errorRequests: number;
  statusCounts: Record<string, number>;
  latenciesMs: number[];
  startedAt: string;
}

const MAX_LATENCY_SAMPLES = 500;

export const apiMetrics: ApiMetricsState = {
  totalRequests: 0,
  errorRequests: 0,
  statusCounts: {},
  latenciesMs: [],
  startedAt: new Date().toISOString(),
};

export function getApiMetricsSnapshot() {
  const sorted = [...apiMetrics.latenciesMs].sort((a, b) => a - b);
  const avg =
    sorted.length > 0 ? Math.round(sorted.reduce((a, b) => a + b, 0) / sorted.length) : 0;
  const p95 = sorted.length > 0 ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 0;
  return {
    startedAt: apiMetrics.startedAt,
    totalRequests: apiMetrics.totalRequests,
    errorRequests: apiMetrics.errorRequests,
    errorRate:
      apiMetrics.totalRequests > 0
        ? Number((apiMetrics.errorRequests / apiMetrics.totalRequests).toFixed(4))
        : 0,
    avgLatencyMs: avg,
    p95LatencyMs: p95,
    statusCounts: { ...apiMetrics.statusCounts },
  };
}

const SAFE_REQ_ID_RE = /^[a-zA-Z0-9_-]{8,100}$/;

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header('x-request-id');
  const reqId =
    incoming && SAFE_REQ_ID_RE.test(incoming) ? incoming : `req_${crypto.randomUUID().replace(/-/g, '')}`;
  req.requestId = reqId;
  res.setHeader('X-Request-Id', reqId);

  const started = Date.now();
  res.on('finish', () => {
    if (req.path === '/health/live') return;
    const elapsed = Date.now() - started;
    apiMetrics.totalRequests += 1;
    const bucket = `${Math.floor(res.statusCode / 100)}xx`;
    apiMetrics.statusCounts[bucket] = (apiMetrics.statusCounts[bucket] ?? 0) + 1;
    if (res.statusCode >= 500) {
      apiMetrics.errorRequests += 1;
    }
    apiMetrics.latenciesMs.push(elapsed);
    if (apiMetrics.latenciesMs.length > MAX_LATENCY_SAMPLES) {
      apiMetrics.latenciesMs.shift();
    }
  });

  next();
}
