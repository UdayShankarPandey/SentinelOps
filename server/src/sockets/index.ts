import http from 'node:http';
import { Server as SocketIOServer, Socket } from 'socket.io';
import mongoose from 'mongoose';
import type { Redis } from 'ioredis';
import { getEnv } from '../config/env.js';
import { getLogger } from '../config/logger.js';
import { createRedisConnection } from '../config/redis.js';
import { verifyAccessToken } from '../middleware/authenticate.js';
import { MembershipModel } from '../modules/memberships/membership.model.js';
import { UserModel } from '../modules/auth/user.model.js';

export type RealtimeEventName =
  | 'service:status'
  | 'metric:update'
  | 'alert:created'
  | 'alert:updated'
  | 'incident:created'
  | 'incident:updated'
  | 'notification:new';

interface RealtimeEnvelope {
  target: 'org' | 'user';
  targetId: string;
  event: RealtimeEventName;
  payload: Record<string, unknown>;
}

const REDIS_CHANNEL = 'sentinelops:realtime';

interface SocketData {
  userId: string;
  email: string;
  joinedOrgIds: Set<string>;
  subscribedServiceIds: Set<string>;
}

let ioInstance: SocketIOServer | null = null;
let redisPub: Redis | null = null;
let redisSub: Redis | null = null;

function dispatchLocal(envelope: RealtimeEnvelope): void {
  if (!ioInstance) return;
  const room =
    envelope.target === 'org' ? `org:${envelope.targetId}` : `user:${envelope.targetId}`;

  if (envelope.event === 'metric:update' && typeof envelope.payload.serviceId === 'string') {
    const svcId = envelope.payload.serviceId;
    const socketsInOrg = ioInstance.sockets.adapter.rooms.get(room);
    if (!socketsInOrg) return;
    for (const sid of socketsInOrg) {
      const sock = ioInstance.sockets.sockets.get(sid);
      if (!sock) continue;
      const data = sock.data as SocketData;
      // If client explicitly subscribed to specific services, scope metric updates accordingly
      if (data.subscribedServiceIds.size === 0 || data.subscribedServiceIds.has(svcId)) {
        sock.emit(envelope.event, envelope.payload);
      }
    }
    return;
  }

  ioInstance.to(room).emit(envelope.event, envelope.payload);
}

export async function publishRealtimeEvent(envelope: RealtimeEnvelope): Promise<void> {
  // Always deliver directly when IO lives in this process
  if (ioInstance) {
    dispatchLocal(envelope);
    return;
  }

  // Separate worker process: publish via Redis Pub/Sub so API forwards to authorized rooms
  const env = getEnv();
  if (env.QUEUE_DRIVER === 'bullmq' && env.REDIS_URL) {
    if (!redisPub) {
      redisPub = createRedisConnection(env.REDIS_URL);
    }
    try {
      await redisPub.publish(REDIS_CHANNEL, JSON.stringify(envelope));
    } catch (err) {
      getLogger().warn(
        { err: err instanceof Error ? err.message : 'publish failed' },
        'Failed to publish realtime event to Redis',
      );
    }
  }
}

export function emitOrgEvent(
  organizationId: string,
  event: Exclude<RealtimeEventName, 'notification:new'>,
  payload: Record<string, unknown>,
): void {
  void publishRealtimeEvent({
    target: 'org',
    targetId: organizationId,
    event,
    payload,
  });
}

export function emitUserEvent(
  userId: string,
  event: 'notification:new',
  payload: Record<string, unknown>,
): void {
  void publishRealtimeEvent({
    target: 'user',
    targetId: userId,
    event,
    payload,
  });
}

export function getSocketStats(): { connectedClients: number; activeRooms: number } {
  if (!ioInstance) return { connectedClients: 0, activeRooms: 0 };
  return {
    connectedClients: ioInstance.engine.clientsCount,
    activeRooms: ioInstance.sockets.adapter.rooms.size,
  };
}

/**
 * Immediately evicts a user's sockets from an organization room when membership is revoked
 * or informs them to re-sync permissions when their role changes.
 */
export async function enforceMembershipChangeOnSockets(
  organizationId: string,
  userId: string,
  action: 'revoked' | 'role_changed',
  newRole?: string,
): Promise<void> {
  if (!ioInstance) return;
  const userRoom = ioInstance.sockets.adapter.rooms.get(`user:${userId}`);
  if (!userRoom) return;
  const orgRoomName = `org:${organizationId}`;

  for (const sid of userRoom) {
    const sock = ioInstance.sockets.sockets.get(sid);
    if (!sock) continue;
    const data = sock.data as SocketData;
    if (action === 'revoked') {
      await sock.leave(orgRoomName);
      data.joinedOrgIds.delete(organizationId);
      sock.emit('membership:revoked', { organizationId });
    } else if (action === 'role_changed' && data.joinedOrgIds.has(organizationId)) {
      sock.emit('membership:updated', { organizationId, role: newRole });
    }
  }
}

export function attachSocketServer(httpServer: http.Server): SocketIOServer {
  const env = getEnv();
  const logger = getLogger();

  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: env.CLIENT_ORIGINS,
      credentials: true,
      methods: ['GET', 'POST'],
    },
    transports: ['websocket', 'polling'],
  });

  // Authenticate every socket handshake strictly via access JWT
  io.use(async (socket, next) => {
    try {
      const authToken =
        typeof socket.handshake.auth?.token === 'string'
          ? socket.handshake.auth.token
          : undefined;
      const headerAuth = socket.handshake.headers.authorization;
      const token =
        authToken || (headerAuth?.startsWith('Bearer ') ? headerAuth.slice(7).trim() : undefined);

      if (!token) {
        next(new Error('UNAUTHORIZED'));
        return;
      }

      const payload = verifyAccessToken(token);
      const user = await UserModel.findById(payload.sub)
        .select('_id emailNormalized status')
        .lean();
      if (!user || user.status !== 'active') {
        next(new Error('UNAUTHORIZED'));
        return;
      }

      const data: SocketData = {
        userId: user._id.toString(),
        email: user.emailNormalized,
        joinedOrgIds: new Set(),
        subscribedServiceIds: new Set(),
      };
      socket.data = data;
      next();
    } catch {
      next(new Error('UNAUTHORIZED'));
    }
  });

  io.on('connection', (socket: Socket) => {
    const data = socket.data as SocketData;
    void socket.join(`user:${data.userId}`);
    logger.debug({ socketId: socket.id, userId: data.userId }, 'Socket connected');

    // Only allow joining org rooms verified against active MongoDB membership.
    // Never accept arbitrary room names from clients.
    socket.on(
      'org:join',
      async (
        payload: { organizationId?: string },
        ack?: (res: { ok: boolean; error?: string; role?: string }) => void,
      ) => {
        const orgId = payload?.organizationId;
        if (!orgId || !mongoose.isValidObjectId(orgId)) {
          ack?.({ ok: false, error: 'INVALID_ORGANIZATION_ID' });
          return;
        }
        try {
          const membership = await MembershipModel.findOne({
            organizationId: new mongoose.Types.ObjectId(orgId),
            userId: new mongoose.Types.ObjectId(data.userId),
            status: 'active',
          })
            .select('role')
            .lean();

          if (!membership) {
            logger.warn(
              { userId: data.userId, orgId },
              'Rejected unauthorized Socket.IO org room join',
            );
            ack?.({ ok: false, error: 'FORBIDDEN' });
            return;
          }

          // Leave previously joined org rooms to keep client strictly scoped
          for (const prevOrg of data.joinedOrgIds) {
            if (prevOrg !== orgId) {
              await socket.leave(`org:${prevOrg}`);
              data.joinedOrgIds.delete(prevOrg);
            }
          }
          data.subscribedServiceIds.clear();

          await socket.join(`org:${orgId}`);
          data.joinedOrgIds.add(orgId);
          ack?.({ ok: true, role: membership.role });
        } catch {
          ack?.({ ok: false, error: 'JOIN_FAILED' });
        }
      },
    );

    socket.on('org:leave', async (payload: { organizationId?: string }) => {
      const orgId = payload?.organizationId;
      if (orgId && data.joinedOrgIds.has(orgId)) {
        await socket.leave(`org:${orgId}`);
        data.joinedOrgIds.delete(orgId);
      }
    });

    socket.on(
      'services:subscribe',
      (payload: { serviceIds?: string[] }, ack?: (res: { ok: boolean }) => void) => {
        const list = Array.isArray(payload?.serviceIds)
          ? payload.serviceIds.filter((id) => mongoose.isValidObjectId(id)).slice(0, 50)
          : [];
        data.subscribedServiceIds = new Set(list);
        ack?.({ ok: true });
      },
    );

    socket.on('disconnect', () => {
      logger.debug({ socketId: socket.id }, 'Socket disconnected');
    });
  });

  // Subscribe to Redis channel so separate worker process events bridge seamlessly
  if (env.QUEUE_DRIVER === 'bullmq' && env.REDIS_URL) {
    redisSub = createRedisConnection(env.REDIS_URL);
    void redisSub.subscribe(REDIS_CHANNEL).catch((err) => {
      logger.error({ err: err.message }, 'Failed to subscribe to Redis realtime channel');
    });
    redisSub.on('message', (_channel, message) => {
      try {
        const envelope = JSON.parse(message) as RealtimeEnvelope;
        dispatchLocal(envelope);
      } catch {
        // Ignore malformed messages
      }
    });
  }

  ioInstance = io;
  return io;
}

export async function closeSocketServer(): Promise<void> {
  if (redisSub) {
    const sub = redisSub;
    redisSub = null;
    try {
      await sub.quit();
    } catch {
      sub.disconnect();
    }
  }
  if (redisPub) {
    const pub = redisPub;
    redisPub = null;
    try {
      await pub.quit();
    } catch {
      pub.disconnect();
    }
  }
  if (ioInstance) {
    const io = ioInstance;
    ioInstance = null;
    await new Promise<void>((resolve) => io.close(() => resolve()));
  }
}
