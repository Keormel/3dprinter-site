import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { allowedOrigins } from '../config/env.js';
import { prisma } from '../database/prisma.js';
import { createRedis } from '../lib/redis.js';
import { logger } from '../lib/logger.js';
import { hasPermission, permissionsOf, type Permission } from '../common/auth/permissions.js';
import { verifyAccessToken } from '../modules/auth/tokens.js';
import { AppError } from '../lib/errors.js';
import { REALTIME_CHANNEL, REALTIME_EVENTS, type RealtimeMessage } from './events.js';
import type { AdminRole } from '../generated/prisma/enums.js';

/**
 * Socket.IO server for the admin dashboard (namespace "/admin").
 *
 * Client usage:
 *   const socket = io(`${API}/admin`, { auth: { token: accessToken }, withCredentials: true });
 *   socket.on('order.created', …);
 *   socket.on('auth.expired', async () => { const t = await refresh(); socket.emit('auth.refresh', t); });
 * After reconnecting, clients should refetch lists via REST (events are not replayed).
 */
interface SocketData {
  adminId: string;
  role: AdminRole;
  expTimer?: NodeJS.Timeout;
}

const roomFor = (p: Permission) => `perm:${p}`;

async function authenticate(token: unknown): Promise<{ adminId: string; role: AdminRole; exp: number }> {
  if (typeof token !== 'string' || !token) throw new AppError(401, 'UNAUTHORIZED', 'Missing token');
  const claims = verifyAccessToken(token);
  const admin = await prisma.admin.findUnique({ where: { id: claims.sub }, select: { id: true, role: true, isActive: true } });
  if (!admin || !admin.isActive) throw new AppError(401, 'UNAUTHORIZED', 'Account not active');
  return { adminId: admin.id, role: admin.role, exp: claims.exp };
}

function scheduleExpiry(socket: Socket, exp: number): void {
  const data = socket.data as SocketData;
  if (data.expTimer) clearTimeout(data.expTimer);
  const ms = Math.max(0, exp * 1000 - Date.now());
  data.expTimer = setTimeout(() => {
    socket.emit('auth.expired', { message: 'Access token expired; send auth.refresh or reconnect' });
    // Grace period to deliver a fresh token without reconnecting.
    data.expTimer = setTimeout(() => socket.disconnect(true), 30_000);
  }, ms);
}

function joinRooms(socket: Socket, role: AdminRole): void {
  for (const room of socket.rooms) if (room.startsWith('perm:')) socket.leave(room);
  for (const permission of new Set(Object.values(REALTIME_EVENTS))) {
    if (hasPermission(role, permission)) socket.join(roomFor(permission));
  }
  socket.join(`admin:${(socket.data as SocketData).adminId}`);
}

export function attachSocketServer(httpServer: HttpServer): { io: Server; close: () => Promise<void> } {
  const io = new Server(httpServer, {
    path: '/socket.io',
    serveClient: false,
    cors: { origin: allowedOrigins, credentials: true },
    pingInterval: 25_000,
    pingTimeout: 20_000,
  });

  // Root namespace is not used; refuse it.
  io.of('/').use((_socket, next) => next(new Error('Use the /admin namespace')));

  const nsp = io.of('/admin');
  nsp.use(async (socket, next) => {
    try {
      const auth = await authenticate(socket.handshake.auth?.token);
      Object.assign(socket.data, { adminId: auth.adminId, role: auth.role });
      (socket.data as SocketData & { exp: number }).exp = auth.exp;
      next();
    } catch (err) {
      const e = new Error(err instanceof AppError ? err.code : 'UNAUTHORIZED') as Error & { data?: unknown };
      e.data = { code: err instanceof AppError ? err.code : 'UNAUTHORIZED' };
      next(e);
    }
  });

  nsp.on('connection', (socket) => {
    const data = socket.data as SocketData & { exp: number };
    joinRooms(socket, data.role);
    scheduleExpiry(socket, data.exp);
    socket.emit('ready', { adminId: data.adminId, role: data.role, permissions: permissionsOf(data.role), serverTime: new Date().toISOString() });
    logger.debug({ adminId: data.adminId }, 'Realtime client connected');

    socket.on('auth.refresh', async (token: unknown, ack?: (r: unknown) => void) => {
      try {
        const auth = await authenticate(token);
        if (auth.adminId !== data.adminId) throw new AppError(403, 'FORBIDDEN', 'Token belongs to another admin');
        data.role = auth.role;
        joinRooms(socket, auth.role);
        scheduleExpiry(socket, auth.exp);
        ack?.({ ok: true });
      } catch (err) {
        ack?.({ ok: false, code: err instanceof AppError ? err.code : 'UNAUTHORIZED' });
        socket.disconnect(true);
      }
    });

    socket.on('disconnect', () => {
      if (data.expTimer) clearTimeout(data.expTimer);
    });
  });

  // Relay events published by any process (API, bot, worker) via Redis.
  const subscriber = createRedis('realtime-sub', { maxRetriesPerRequest: null });
  subscriber.subscribe(REALTIME_CHANNEL).catch((err) => logger.error({ err }, 'Realtime subscribe failed'));
  subscriber.on('message', (_channel, raw) => {
    let msg: RealtimeMessage | { event: 'internal.admin.revoked'; payload: { adminId: string } };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.event === 'internal.admin.revoked') {
      nsp.in(`admin:${msg.payload.adminId}`).disconnectSockets(true);
      return;
    }
    const permission = REALTIME_EVENTS[msg.event as keyof typeof REALTIME_EVENTS];
    if (!permission) return;
    nsp.to(roomFor(permission)).emit(msg.event, { ...msg.payload, at: (msg as RealtimeMessage).at });
  });

  return {
    io,
    close: async () => {
      await subscriber.quit().catch(() => undefined);
      await new Promise<void>((resolve) => io.close(() => resolve()));
    },
  };
}
