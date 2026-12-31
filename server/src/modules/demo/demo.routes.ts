import { Router } from 'express';
import { z } from 'zod';
import mongoose from 'mongoose';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant } from '../../middleware/tenant.js';
import { requireOperations } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { sendSuccess } from '../../shared/responses.js';
import { ServiceModel } from '../services/service.model.js';
import { HealthCheckModel } from '../services/healthCheck.model.js';
import { MetricSampleModel } from '../metrics/metricSample.model.js';
import { METRIC_UNIT_MAP } from '../../shared/constants.js';
import { recordAuditLog } from '../audit/audit.service.js';
import { getQueueAdapter, QUEUE_NAMES } from '../../queues/index.js';
import { emitOrgEvent } from '../../sockets/index.js';

const simulateBodySchema = z.object({
  scenario: z.enum(['steady', 'latency_spike', 'outage', 'recovery']).default('steady'),
  serviceId: z.string().regex(/^[0-9a-fA-F]{24}$/).optional(),
  samplesCount: z.number().int().min(1).max(12).default(5),
});

export const demoRouter = Router();
demoRouter.use(authenticate, resolveTenant('header'));

demoRouter.get('/status', async (req, res, next) => {
  try {
    const orgObjId = new mongoose.Types.ObjectId(req.tenant!.organizationId);
    const [simulatedServices, simulatedChecks, liveChecks] = await Promise.all([
      ServiceModel.countDocuments({ organizationId: orgObjId, isSimulated: true }),
      HealthCheckModel.countDocuments({ organizationId: orgObjId, source: 'simulated' }),
      HealthCheckModel.countDocuments({ organizationId: orgObjId, source: 'live' }),
    ]);
    sendSuccess(req, res, {
      organizationIsDemo: req.tenant!.isDemo,
      simulatedServices,
      simulatedChecks,
      liveChecks,
      notice:
        'Simulated telemetry is strictly tagged with source="simulated" and never mixed silently with live checks.',
    });
  } catch (err) {
    next(err);
  }
});

demoRouter.post(
  '/seed-telemetry',
  requireOperations,
  validate({ body: simulateBodySchema }),
  async (req, res, next) => {
    try {
      const orgObjId = new mongoose.Types.ObjectId(req.tenant!.organizationId);
      const filter: Record<string, unknown> = { organizationId: orgObjId };
      if (req.body.serviceId) filter._id = new mongoose.Types.ObjectId(req.body.serviceId);
      const services = await ServiceModel.find(filter).limit(req.body.serviceId ? 1 : 6);

      const now = Date.now();
      const expiresAt = new Date(now + 30 * 24 * 60 * 60 * 1000);
      let checksCreated = 0;
      let metricsCreated = 0;

      for (const svc of services) {
        const scenario = req.body.scenario as 'steady' | 'latency_spike' | 'outage' | 'recovery';
        for (let i = req.body.samplesCount - 1; i >= 0; i -= 1) {
          const ts = new Date(now - i * 30_000);
          const wave = Math.sin(i * 1.1) * 18;
          const isSpike = scenario === 'latency_spike';
          const isOutage = scenario === 'outage';
          const latencyMs = Math.max(
            20,
            Math.round(isSpike ? 1350 + wave * 6 : isOutage ? 4950 : 120 + wave),
          );
          const status = isOutage ? 'down' : isSpike ? 'degraded' : 'up';
          const statusCode = isOutage ? 503 : 200;
          const errorRate = isOutage ? 0.82 : isSpike ? 0.14 : 0.008;
          const cpu = isOutage ? 94 : isSpike ? 83 : 36 + (i % 5) * 4;
          const mem = isOutage ? 89 : isSpike ? 78 : 54 + (i % 4) * 3;
          const rps = isOutage ? 18 : isSpike ? 165 : 95 + (i % 6) * 5;

          await HealthCheckModel.create({
            organizationId: orgObjId,
            serviceId: svc._id,
            checkedAt: ts,
            status,
            latencyMs,
            statusCode,
            errorCode: isOutage ? 'HTTP_STATUS_MISMATCH' : null,
            errorMessage: isOutage ? '[SIMULATED] Upstream returned HTTP 503' : null,
            responseSizeBytes: isOutage ? 128 : 512,
            source: 'simulated',
            jobId: null,
            expiresAt,
          });
          checksCreated += 1;

          const samples = [
            { metricName: 'availability_check' as const, value: isOutage ? 0 : 1 },
            { metricName: 'http_latency_ms' as const, value: latencyMs },
            { metricName: 'http_status_code' as const, value: statusCode },
            { metricName: 'error_rate' as const, value: errorRate },
            { metricName: 'cpu_percent' as const, value: cpu },
            { metricName: 'memory_percent' as const, value: mem },
            { metricName: 'request_rate' as const, value: rps },
          ];
          await MetricSampleModel.insertMany(
            samples.map((s) => ({
              organizationId: orgObjId,
              serviceId: svc._id,
              metricName: s.metricName,
              value: s.value,
              unit: METRIC_UNIT_MAP[s.metricName],
              timestamp: ts,
              source: 'simulated',
              labels: { scenario, simulated: 'true' },
              expiresAt,
            })),
          );
          metricsCreated += samples.length;
        }

        svc.currentStatus =
          scenario === 'outage' ? 'down' : scenario === 'latency_spike' ? 'degraded' : 'healthy';
        svc.lastCheckedAt = new Date(now);
        svc.lastLatencyMs = scenario === 'outage' ? 4950 : scenario === 'latency_spike' ? 1350 : 120;
        svc.lastStatusCode = scenario === 'outage' ? 503 : 200;
        svc.lastErrorCode = scenario === 'outage' ? 'HTTP_STATUS_MISMATCH' : null;
        await svc.save();

        emitOrgEvent(req.tenant!.organizationId, 'service:status', {
          serviceId: svc._id.toString(),
          status: svc.currentStatus,
          checkedAt: svc.lastCheckedAt.toISOString(),
          latencyMs: svc.lastLatencyMs,
          source: 'simulated',
        });

        await getQueueAdapter().enqueue(QUEUE_NAMES.ALERT_EVALUATION, 'evaluate-simulated', {
          organizationId: req.tenant!.organizationId,
          serviceId: svc._id.toString(),
          source: 'simulated',
          windowKey: `sim_${svc._id.toString()}_${Math.floor(now / 1000)}`,
        });
      }

      await recordAuditLog({
        organizationId: req.tenant!.organizationId,
        actorId: req.auth!.userId,
        actorRole: req.tenant!.role,
        action: 'demo.telemetry_generated',
        resourceType: 'organization',
        resourceId: req.tenant!.organizationId,
        metadata: { scenario: req.body.scenario, checksCreated, metricsCreated },
        requestId: req.requestId,
      });

      sendSuccess(req, res, {
        simulated: true,
        scenario: req.body.scenario,
        servicesUpdated: services.length,
        checksCreated,
        metricsCreated,
      });
    } catch (err) {
      next(err);
    }
  },
);
