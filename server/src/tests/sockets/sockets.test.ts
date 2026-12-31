import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { io as ioClient, type Socket } from 'socket.io-client';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { parseEnv, resetEnvCache } from '../../config/env.js';
import { connectDatabase, disconnectDatabase } from '../../config/database.js';
import { closeQueueAdapter, MemoryQueueAdapter, setQueueAdapter } from '../../queues/index.js';
import { attachSocketServer, closeSocketServer, emitOrgEvent, emitUserEvent } from '../../sockets/index.js';
import { createApp } from '../../app.js';

let mongod: MongoMemoryServer;
let httpServer: http.Server;
let baseUrl: string;
let app: ReturnType<typeof createApp>;

function connectSocket(token?: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const client = ioClient(baseUrl, {
      auth: token ? { token } : {},
      transports: ['websocket'],
      reconnection: false,
      timeout: 4000,
    });
    client.once('connect', () => resolve(client));
    client.once('connect_error', (err) => {
      client.disconnect();
      reject(err);
    });
  });
}

describe('Socket.IO authentication, tenant room isolation, and revocation eviction', () => {
  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    const env = parseEnv({
      NODE_ENV: 'test',
      PORT: '4097',
      MONGODB_URI: mongod.getUri('sentinelops_socket_test'),
      QUEUE_DRIVER: 'memory',
      ACCESS_TOKEN_SECRET: 'test-access-secret-key-at-least-32-bytes-long',
      REFRESH_TOKEN_SECRET: 'test-refresh-secret-key-at-least-32-bytes-long',
      CLIENT_ORIGIN: 'http://localhost:5173',
      COOKIE_SECURE: 'false',
      BCRYPT_ROUNDS: '4',
      LOG_LEVEL: 'silent',
    });
    resetEnvCache(env);
    setQueueAdapter(new MemoryQueueAdapter());
    await connectDatabase(env.MONGODB_URI);

    app = createApp();
    httpServer = http.createServer(app);
    attachSocketServer(httpServer);
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = httpServer.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await closeSocketServer();
    httpServer?.close();
    await closeQueueAdapter();
    await disconnectDatabase();
    await mongod?.stop();
  });

  it('rejects unauthenticated handshakes and unauthorized cross-tenant room joins, delivers authorized events only, and evicts revoked members', async () => {
    await expect(connectSocket()).rejects.toThrow();

    const regA = await request(app)
      .post('/api/v1/auth/register')
      .send({ displayName: 'Sock A', email: 'socka@t.test', password: 'Password123!' });
    const tokenA = regA.body.data.accessToken as string;
    const orgA = await request(app)
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'Socket Org A' });
    const orgAId = orgA.body.data.id as string;

    const regB = await request(app)
      .post('/api/v1/auth/register')
      .send({ displayName: 'Sock B', email: 'sockb@t.test', password: 'Password123!' });
    const tokenB = regB.body.data.accessToken as string;
    const userBId = regB.body.data.user.id as string;

    const sockA = await connectSocket(tokenA);
    const sockB = await connectSocket(tokenB);

    try {
      // Sock A joins its own org room -> ok
      const ackA = await new Promise<{ ok: boolean; error?: string }>((resolve) =>
        sockA.emit('org:join', { organizationId: orgAId }, resolve),
      );
      expect(ackA.ok).toBe(true);

      // Sock B attempts to join Org A room -> rejected!
      const ackB = await new Promise<{ ok: boolean; error?: string }>((resolve) =>
        sockB.emit('org:join', { organizationId: orgAId }, resolve),
      );
      expect(ackB.ok).toBe(false);
      expect(ackB.error).toBe('FORBIDDEN');

      // Org event reaches Sock A ONLY
      let bGotAlert = false;
      sockB.on('alert:created', () => {
        bGotAlert = true;
      });
      const aAlertPromise = new Promise<{ alertId: string }>((resolve) =>
        sockA.once('alert:created', resolve),
      );
      emitOrgEvent(orgAId, 'alert:created', { alertId: 'al_123', severity: 'critical' });
      expect((await aAlertPromise).alertId).toBe('al_123');
      await new Promise((r) => setTimeout(r, 80));
      expect(bGotAlert).toBe(false);

      // User notification scoped strictly to User B
      let aGotNotif = false;
      sockA.on('notification:new', () => {
        aGotNotif = true;
      });
      const bNotifPromise = new Promise<{ notificationId: string }>((resolve) =>
        sockB.once('notification:new', resolve),
      );
      emitUserEvent(userBId, 'notification:new', { notificationId: 'n_only_b', type: 'system' });
      expect((await bNotifPromise).notificationId).toBe('n_only_b');
      await new Promise((r) => setTimeout(r, 80));
      expect(aGotNotif).toBe(false);

      // Invite B to A, join, then remove B -> sockB immediately receives membership:revoked!
      const invite = await request(app)
        .post(`/api/v1/organizations/${orgAId}/members/invite`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ email: 'sockb@t.test', role: 'viewer' });
      const bMembershipId = invite.body.data.id as string;

      const joinOk = await new Promise<{ ok: boolean }>((resolve) =>
        sockB.emit('org:join', { organizationId: orgAId }, resolve),
      );
      expect(joinOk.ok).toBe(true);

      const evicted = new Promise<{ organizationId: string }>((resolve) =>
        sockB.once('membership:revoked', resolve),
      );
      await request(app)
        .delete(`/api/v1/organizations/${orgAId}/members/${bMembershipId}`)
        .set('Authorization', `Bearer ${tokenA}`);
      expect((await evicted).organizationId).toBe(orgAId);
    } finally {
      sockA.disconnect();
      sockB.disconnect();
    }
  });
});
