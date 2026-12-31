import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { parseEnv, resetEnvCache } from '../../config/env.js';
import { connectDatabase, disconnectDatabase } from '../../config/database.js';
import { closeQueueAdapter, MemoryQueueAdapter, setQueueAdapter } from '../../queues/index.js';
import { createApp } from '../../app.js';
import { AlertModel } from '../../modules/alerts/alert.model.js';
import { AlertRuleModel } from '../../modules/alert-rules/alertRule.model.js';
import { AuditLogModel } from '../../modules/audit/auditLog.model.js';
import { upsertBreachedAlert } from '../../modules/alerts/alert.service.js';
import { IncidentModel } from '../../modules/incidents/incident.model.js';
import { IncidentEventModel } from '../../modules/incidents/incidentEvent.model.js';
import { processNotificationJob } from '../../workers/notificationWorker.js';
import mongoose from 'mongoose';

let mongod: MongoMemoryServer;
let app: ReturnType<typeof createApp>;

describe('Alert dedupe concurrency, correlation, ingestion, export, audit immutability & resilience', () => {
  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    const env = parseEnv({
      NODE_ENV: 'test',
      PORT: '4098',
      MONGODB_URI: mongod.getUri('sentinelops_pipeline_test'),
      QUEUE_DRIVER: 'memory',
      ACCESS_TOKEN_SECRET: 'test-access-secret-key-at-least-32-bytes-long',
      REFRESH_TOKEN_SECRET: 'test-refresh-secret-key-at-least-32-bytes-long',
      CLIENT_ORIGIN: 'http://localhost:5173',
      COOKIE_SECURE: 'false',
      BCRYPT_ROUNDS: '4',
      EMAIL_PROVIDER_MODE: 'webhook',
      EMAIL_PROVIDER_WEBHOOK_URL: 'http://127.0.0.1:1/unreachable-webhook',
      LOG_LEVEL: 'silent',
    });
    resetEnvCache(env);
    setQueueAdapter(new MemoryQueueAdapter());
    await connectDatabase(env.MONGODB_URI);
    app = createApp();
  });

  afterAll(async () => {
    await closeQueueAdapter();
    await disconnectDatabase();
    await mongod.stop();
  });

  it('deduplicates concurrent active alerts from parallel workers into a single alert record', async () => {
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({ displayName: 'SRE Lead', email: 'sre@pipe.test', password: 'Password123!' });
    const token = reg.body.data.accessToken as string;

    const org = await request(app)
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Pipeline Org' });
    const orgId = org.body.data.id as string;

    const svc = await request(app)
      .post('/api/v1/services')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ name: 'Orders API', baseUrl: 'https://orders.example.com', isSimulated: true });
    const svcId = svc.body.data.id as string;

    const ruleRes = await request(app)
      .post('/api/v1/alert-rules')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({
        name: 'Orders High Latency',
        metric: 'http_latency_ms',
        operator: 'gt',
        threshold: 800,
        samplesToTrigger: 2,
        windowSampleCount: 3,
        minSampleCount: 2,
        severity: 'high',
      });
    expect(ruleRes.status).toBe(201);
    const rule = await AlertRuleModel.findById(ruleRes.body.data.id);
    expect(rule).toBeTruthy();

    // Ensure partial unique index is synced before racing
    await AlertModel.syncIndexes();

    // Fire two concurrent workers for the exact same rule/service/window
    const [r1, r2] = await Promise.all([
      upsertBreachedAlert({
        organizationId: orgId,
        rule: rule!,
        serviceId: svcId,
        serviceName: 'Orders API',
        source: 'simulated',
        observedValue: 1350,
        threshold: 800,
        summary: 'Latency > 800ms',
        details: {},
        sampleCount: 3,
        breachCount: 3,
        windowKey: 'win-concurrent-1',
      }),
      upsertBreachedAlert({
        organizationId: orgId,
        rule: rule!,
        serviceId: svcId,
        serviceName: 'Orders API',
        source: 'simulated',
        observedValue: 1410,
        threshold: 800,
        summary: 'Latency > 800ms',
        details: {},
        sampleCount: 3,
        breachCount: 3,
        windowKey: 'win-concurrent-2',
      }),
    ]);

    expect([r1.created, r2.created].filter(Boolean).length).toBe(1);
    const activeCount = await AlertModel.countDocuments({
      organizationId: new mongoose.Types.ObjectId(orgId),
      isActive: true,
    });
    expect(activeCount).toBe(1);

    // Audit log immutability check
    await expect(
      AuditLogModel.updateMany({ organizationId: orgId }, { $set: { action: 'tampered' } }),
    ).rejects.toThrow(/append-only/);
    await expect(
      AuditLogModel.deleteMany({ organizationId: orgId }),
    ).rejects.toThrow(/append-only/);
  });

  it('validates ingestion keys, clock skew, revocation, incident state transitions, notification isolation, and export', async () => {
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({ displayName: 'Ops Admin', email: 'ops@pipe2.test', password: 'Password123!' });
    const token = reg.body.data.accessToken as string;

    const org = await request(app)
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Ops Org' });
    const orgId = org.body.data.id as string;

    const svc = await request(app)
      .post('/api/v1/services')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ name: 'Edge API', baseUrl: 'https://edge.example.com', isSimulated: false });
    const svcId = svc.body.data.id as string;

    // Create ingestion key
    const keyRes = await request(app)
      .post('/api/v1/ingestion-keys')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ name: 'Edge Agent', serviceId: svcId });
    expect(keyRes.status).toBe(201);
    const plaintextKey = keyRes.body.data.plaintextKey as string;
    const keyId = keyRes.body.data.id as string;

    // Reject stale timestamp outside skew window
    const stale = await request(app)
      .post('/api/v1/ingest/metrics')
      .set('X-Ingestion-Key', plaintextKey)
      .send({
        samples: [
          { metricName: 'cpu_percent', value: 45, unit: 'percent', timestamp: '2020-01-01T00:00:00.000Z' },
        ],
      });
    expect(stale.status).toBe(422);

    // Accept valid fresh sample
    const fresh = await request(app)
      .post('/api/v1/ingest/metrics')
      .set('X-Ingestion-Key', plaintextKey)
      .send({
        samples: [
          { metricName: 'cpu_percent', value: 42.5, unit: 'percent', timestamp: new Date().toISOString() },
        ],
      });
    expect(fresh.status).toBe(201);
    expect(fresh.body.data.source).toBe('ingested');

    // Revoke key -> subsequent ingestion denied
    await request(app)
      .delete(`/api/v1/ingestion-keys/${keyId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);
    const afterRevoke = await request(app)
      .post('/api/v1/ingest/metrics')
      .set('X-Ingestion-Key', plaintextKey)
      .send({
        samples: [
          { metricName: 'cpu_percent', value: 50, unit: 'percent', timestamp: new Date().toISOString() },
        ],
      });
    expect(afterRevoke.status).toBe(401);

    // Incident invalid transition rejected, valid transitions create immutable timeline events
    const inc = await request(app)
      .post('/api/v1/incidents')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ title: 'Edge API Outage', severity: 'critical', affectedServiceIds: [svcId] });
    const incId = inc.body.data.id as string;

    const badTrans = await request(app)
      .patch(`/api/v1/incidents/${incId}/status`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ status: 'monitoring' });
    expect(badTrans.status).toBe(409);

    const ack = await request(app)
      .post(`/api/v1/incidents/${incId}/acknowledge`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);
    expect(ack.status).toBe(200);
    expect(ack.body.data.status).toBe('acknowledged');

    // Simulate failed email webhook notification -> incident MUST remain persisted & untouched!
    await processNotificationJob({
      organizationId: orgId,
      userIds: [reg.body.data.user.id],
      type: 'incident_created',
      severity: 'critical',
      title: 'Test notification failure isolation',
      summary: 'Webhook intentionally unreachable',
      incidentId: incId,
    });
    const persistedInc = await IncidentModel.findById(incId).lean();
    expect(persistedInc).toBeTruthy();
    const events = await IncidentEventModel.find({ incidentId: incId }).lean();
    expect(events.some((e) => e.eventType === 'notification_failed')).toBe(true);

    // Resolve and export Markdown summary
    const resolved = await request(app)
      .patch(`/api/v1/incidents/${incId}/status`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ status: 'resolved', resolutionSummary: 'Traffic shifted safely.' });
    expect(resolved.status).toBe(200);

    const mdExport = await request(app)
      .get(`/api/v1/incidents/${incId}/export?format=markdown`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);
    expect(mdExport.status).toBe(200);
    expect(mdExport.text).toContain('Edge API Outage');
    expect(mdExport.text).toContain('Traffic shifted safely.');

    // Health endpoints
    const live = await request(app).get('/health/live');
    expect(live.status).toBe(200);
    const ready = await request(app).get('/health/ready');
    expect(ready.status).toBe(200);
    expect(ready.body.dependencies.mongodb.ok).toBe(true);
  });
});
