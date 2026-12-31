import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { parseEnv, resetEnvCache } from '../../config/env.js';
import { connectDatabase, disconnectDatabase } from '../../config/database.js';
import { closeQueueAdapter, MemoryQueueAdapter, setQueueAdapter } from '../../queues/index.js';
import { createApp } from '../../app.js';

let mongod: MongoMemoryServer;
let app: ReturnType<typeof createApp>;

function extractRefreshCookie(setCookie: string[] | undefined): string {
  const match = (setCookie ?? []).find((c) => c.startsWith('sops_refresh='));
  return match ? match.split(';')[0] : '';
}

function extractCsrfValue(setCookie: string[] | undefined): string {
  const match = (setCookie ?? []).find((c) => c.startsWith('sops_csrf='));
  if (!match) return '';
  return match.split(';')[0].split('=')[1] ?? '';
}

describe('Auth, refresh rotation/reuse, RBAC, immediate role downgrade & tenant isolation', () => {
  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    const env = parseEnv({
      NODE_ENV: 'test',
      PORT: '4099',
      MONGODB_URI: mongod.getUri('sentinelops_auth_test'),
      QUEUE_DRIVER: 'memory',
      ACCESS_TOKEN_SECRET: 'test-access-secret-key-at-least-32-bytes-long',
      REFRESH_TOKEN_SECRET: 'test-refresh-secret-key-at-least-32-bytes-long',
      CLIENT_ORIGIN: 'http://localhost:5173',
      COOKIE_SECURE: 'false',
      BCRYPT_ROUNDS: '4',
      ALLOW_PRIVATE_NETWORK_CHECKS: 'true',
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

  it('registers, logs in, rotates refresh token, detects replay/reuse, and revokes on logout', async () => {
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({ displayName: 'Alice Admin', email: 'alice@tenant-a.test', password: 'Password123!' });
    expect(reg.status).toBe(201);
    expect(reg.body.data.accessToken).toBeTruthy();

    const firstRefresh = extractRefreshCookie(reg.headers['set-cookie']);
    const firstCsrf = extractCsrfValue(reg.headers['set-cookie']);
    expect(firstRefresh).toBeTruthy();

    // Rotate refresh token once
    const rot1 = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `${firstRefresh}; sops_csrf=${firstCsrf}`)
      .set('X-CSRF-Token', firstCsrf);
    expect(rot1.status).toBe(200);
    const secondRefresh = extractRefreshCookie(rot1.headers['set-cookie']);
    const secondCsrf = extractCsrfValue(rot1.headers['set-cookie']);
    expect(secondRefresh).not.toBe(firstRefresh);

    // Replay the already-rotated first refresh token -> triggers reuse detection & family revocation!
    const replay = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `${firstRefresh}; sops_csrf=${firstCsrf}`)
      .set('X-CSRF-Token', firstCsrf);
    expect(replay.status).toBe(401);

    // Even the newest token from the compromised family is now revoked!
    const afterRevoke = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `${secondRefresh}; sops_csrf=${secondCsrf}`)
      .set('X-CSRF-Token', secondCsrf);
    expect(afterRevoke.status).toBe(401);

    // Bad login returns generic message
    const badLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'alice@tenant-a.test', password: 'WrongPassword1!' });
    expect(badLogin.status).toBe(401);
    expect(badLogin.body.error.message).toBe('Invalid email or password');

    // Valid login + logout revokes session
    const goodLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'alice@tenant-a.test', password: 'Password123!' });
    expect(goodLogin.status).toBe(200);
    const logoutRefresh = extractRefreshCookie(goodLogin.headers['set-cookie']);
    const logoutCsrf = extractCsrfValue(goodLogin.headers['set-cookie']);

    const logoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', `${logoutRefresh}; sops_csrf=${logoutCsrf}`)
      .set('X-CSRF-Token', logoutCsrf);
    expect(logoutRes.status).toBe(200);

    const afterLogout = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `${logoutRefresh}; sops_csrf=${logoutCsrf}`)
      .set('X-CSRF-Token', logoutCsrf);
    expect(afterLogout.status).toBe(401);
  });

  it('enforces cross-tenant isolation, semantic 422 errors, RBAC, and immediate role downgrade', async () => {
    const regA = await request(app)
      .post('/api/v1/auth/register')
      .send({ displayName: 'Owner A', email: 'ownera@a.test', password: 'Password123!' });
    const tokenA = regA.body.data.accessToken as string;

    const orgA = await request(app)
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'Tenant Alpha' });
    expect(orgA.status).toBe(201);
    const orgAId = orgA.body.data.id as string;

    const regB = await request(app)
      .post('/api/v1/auth/register')
      .send({ displayName: 'Owner B', email: 'ownerb@b.test', password: 'Password123!' });
    const tokenB = regB.body.data.accessToken as string;

    const orgB = await request(app)
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ name: 'Tenant Beta' });
    const orgBId = orgB.body.data.id as string;

    // Semantic validation envelope check (intervalSeconds < 30 -> 422)
    const invalidSvc = await request(app)
      .post('/api/v1/services')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgAId)
      .send({ name: 'Bad Svc', baseUrl: 'https://example.com', intervalSeconds: 5 });
    expect(invalidSvc.status).toBe(422);
    expect(invalidSvc.body.error.code).toBe('VALIDATION_ERROR');
    expect(invalidSvc.body.requestId).toBeTruthy();

    // Valid service in Tenant A
    const svcA = await request(app)
      .post('/api/v1/services')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgAId)
      .send({ name: 'Alpha API', baseUrl: 'https://alpha.example.com', intervalSeconds: 60, isSimulated: true });
    expect(svcA.status).toBe(201);
    const svcAId = svcA.body.data.id as string;

    // Tenant B CANNOT read, update, or delete Tenant A's service (safe 404 denial)
    const crossRead = await request(app)
      .get(`/api/v1/services/${svcAId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .set('X-Organization-Id', orgBId);
    expect(crossRead.status).toBe(404);

    const crossMutate = await request(app)
      .patch(`/api/v1/services/${svcAId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .set('X-Organization-Id', orgBId)
      .send({ name: 'Hijacked' });
    expect(crossMutate.status).toBe(404);

    // Tenant B CANNOT impersonate Tenant A via X-Organization-Id header
    const crossOrgHeader = await request(app)
      .get('/api/v1/services')
      .set('Authorization', `Bearer ${tokenB}`)
      .set('X-Organization-Id', orgAId);
    expect(crossOrgHeader.status).toBe(403);

    // Create incident in Tenant A and invite a Developer
    const regDev = await request(app)
      .post('/api/v1/auth/register')
      .send({ displayName: 'Dev User', email: 'dev@a.test', password: 'Password123!' });
    const devToken = regDev.body.data.accessToken as string;
    const devUserId = regDev.body.data.user.id as string;

    const invited = await request(app)
      .post(`/api/v1/organizations/${orgAId}/members/invite`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ email: 'dev@a.test', role: 'developer' });
    expect(invited.status).toBe(201);
    const devMembershipId = invited.body.data.id as string;

    const inc = await request(app)
      .post('/api/v1/incidents')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgAId)
      .send({ title: 'Alpha Latency Spike', severity: 'high' });
    const incId = inc.body.data.id as string;

    // Developer CANNOT comment on unassigned incident
    const devUnassigned = await request(app)
      .post(`/api/v1/incidents/${incId}/events`)
      .set('Authorization', `Bearer ${devToken}`)
      .set('X-Organization-Id', orgAId)
      .send({ message: 'Should be blocked' });
    expect(devUnassigned.status).toBe(403);

    // Admin assigns incident to Developer -> Developer CAN now comment!
    await request(app)
      .post(`/api/v1/incidents/${incId}/assign`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgAId)
      .send({ assigneeId: devUserId });

    const devAssigned = await request(app)
      .post(`/api/v1/incidents/${incId}/events`)
      .set('Authorization', `Bearer ${devToken}`)
      .set('X-Organization-Id', orgAId)
      .send({ message: 'Investigating assigned incident' });
    expect(devAssigned.status).toBe(201);

    // Admin downgrades Developer -> Viewer; subsequent write API request MUST fail immediately!
    const downgrade = await request(app)
      .patch(`/api/v1/organizations/${orgAId}/members/${devMembershipId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ role: 'viewer' });
    expect(downgrade.status).toBe(200);

    const afterDowngrade = await request(app)
      .post(`/api/v1/incidents/${incId}/events`)
      .set('Authorization', `Bearer ${devToken}`)
      .set('X-Organization-Id', orgAId)
      .send({ message: 'Should now be forbidden' });
    expect(afterDowngrade.status).toBe(403);

    // Viewer cannot create alert rule or read audit logs
    const viewerRule = await request(app)
      .post('/api/v1/alert-rules')
      .set('Authorization', `Bearer ${devToken}`)
      .set('X-Organization-Id', orgAId)
      .send({ name: 'Unauthorized Rule', metric: 'http_latency_ms', operator: 'gt', threshold: 500 });
    expect(viewerRule.status).toBe(403);

    const viewerAudit = await request(app)
      .get('/api/v1/audit-logs')
      .set('Authorization', `Bearer ${devToken}`)
      .set('X-Organization-Id', orgAId);
    expect(viewerAudit.status).toBe(403);

    // Admin CAN read audit logs containing member.updated
    const adminAudit = await request(app)
      .get('/api/v1/audit-logs')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Organization-Id', orgAId);
    expect(adminAudit.status).toBe(200);
    expect(adminAudit.body.data.some((l: { action: string }) => l.action === 'member.updated')).toBe(true);
  });
});
