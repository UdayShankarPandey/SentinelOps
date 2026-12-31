import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import swaggerUi from 'swagger-ui-express';
import { getEnv } from './config/env.js';
import { getLogger } from './config/logger.js';
import { requestIdMiddleware } from './middleware/requestId.js';
import { getRateLimiters } from './middleware/rateLimit.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { openApiSpec } from './shared/openapi.js';

import { healthRouter, systemMetricsRouter } from './modules/health/health.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { organizationsRouter } from './modules/organizations/organization.routes.js';
import { servicesRouter } from './modules/services/service.routes.js';
import { dependenciesRouter } from './modules/dependencies/dependency.routes.js';
import {
  ingestRouter,
  ingestionKeysRouter,
  metricsRouter,
} from './modules/metrics/metrics.routes.js';
import { analyticsRouter } from './modules/metrics/analytics.routes.js';
import { alertRulesRouter } from './modules/alert-rules/alertRule.routes.js';
import { alertsRouter } from './modules/alerts/alert.routes.js';
import { incidentsRouter } from './modules/incidents/incident.routes.js';
import { suppressionsRouter } from './modules/suppressions/suppression.routes.js';
import { onCallRouter } from './modules/on-call/onCall.routes.js';
import { notificationsRouter } from './modules/notifications/notifications.routes.js';
import { auditRouter } from './modules/audit/audit.routes.js';
import { demoRouter } from './modules/demo/demo.routes.js';

export function createApp() {
  const env = getEnv();
  const logger = getLogger();
  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Security headers
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: false, // Swagger UI & Vite dev compatibility; SPA served via nginx with CSP
    }),
  );

  // Strict CORS allowlist
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) return callback(null, true);
        const normalized = origin.replace(/\/$/, '');
        if (env.CLIENT_ORIGINS.includes(normalized)) {
          return callback(null, true);
        }
        return callback(new Error('Origin not allowed by CORS policy'));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'X-Organization-Id',
        'X-Request-Id',
        'X-CSRF-Token',
        'X-Ingestion-Key',
        'X-SentinelOps-Client',
      ],
      exposedHeaders: ['X-Request-Id', 'Content-Disposition'],
    }),
  );

  app.use(requestIdMiddleware);
  app.use(cookieParser());
  app.use(express.json({ limit: '512kb' }));
  app.use(express.urlencoded({ extended: false, limit: '64kb' }));

  // Lightweight structured request log (no secrets/headers dumped)
  app.use((req, res, next) => {
    if (req.path === '/health/live') return next();
    const start = Date.now();
    res.on('finish', () => {
      logger.info(
        {
          requestId: req.requestId,
          method: req.method,
          path: req.path,
          statusCode: res.statusCode,
          durationMs: Date.now() - start,
          orgId: req.tenant?.organizationId,
        },
        'http_request',
      );
    });
    next();
  });

  // Liveness & readiness probes
  app.use('/health', healthRouter);

  const limiters = getRateLimiters();
  const api = express.Router();
  api.use(limiters.api);

  // OpenAPI contract & interactive Swagger UI
  api.get('/docs/openapi.json', (_req, res) => {
    res.json(openApiSpec);
  });
  api.use('/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

  // Domain routes (prefix: /api/v1)
  api.use('/auth', limiters.auth, authRouter);
  api.use('/ingest', limiters.ingest, ingestRouter);
  api.use('/organizations', organizationsRouter);
  api.use('/services', servicesRouter);
  api.use('/dependencies', dependenciesRouter);
  api.use('/metrics', metricsRouter);
  api.use('/ingestion-keys', ingestionKeysRouter);
  api.use('/analytics', analyticsRouter);
  api.use('/alert-rules', alertRulesRouter);
  api.use('/alerts', alertsRouter);
  api.use('/incidents', incidentsRouter);
  api.use('/suppressions', suppressionsRouter);
  api.use('/on-call-policies', onCallRouter);
  api.use('/notifications', notificationsRouter);
  api.use('/audit-logs', auditRouter);
  api.use('/demo', demoRouter);
  api.use('/system/metrics', systemMetricsRouter);

  app.use('/api/v1', api);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
