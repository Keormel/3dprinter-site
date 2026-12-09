import { redis } from '../lib/redis.js';
import { logger } from '../lib/logger.js';
import type { Permission } from '../common/auth/permissions.js';

/**
 * Real-time events for the admin dashboard. Any process (API, bot, worker) publishes
 * to a Redis channel; the API process relays to Socket.IO clients that have the
 * permission required for that event. Payloads contain summaries only — clients
 * fetch full details through the REST API.
 */
export const REALTIME_CHANNEL = 'printshop:realtime';

export const REALTIME_EVENTS = {
  'order.created': 'orders:read',
  'order.updated': 'orders:read',
  'order.status.changed': 'orders:read',
  'order.deleted': 'orders:read',
  'notification.created': 'notifications:read',
  'dashboard.updated': 'dashboard:read',
} as const satisfies Record<string, Permission>;

export type RealtimeEvent = keyof typeof REALTIME_EVENTS;

export interface RealtimeMessage {
  event: RealtimeEvent;
  payload: Record<string, unknown>;
  at: string;
}

export async function publishEvent(event: RealtimeEvent, payload: Record<string, unknown>): Promise<void> {
  const message: RealtimeMessage = { event, payload, at: new Date().toISOString() };
  try {
    await redis().publish(REALTIME_CHANNEL, JSON.stringify(message));
  } catch (err) {
    // Real-time is best effort: dashboards resync over REST after reconnecting.
    logger.warn({ err: { message: (err as Error).message }, event }, 'Failed to publish realtime event');
  }
}

/** Convenience: publish order change + dashboard refresh hint. */
export async function publishOrderEvent(
  event: Extract<RealtimeEvent, `order.${string}`>,
  payload: Record<string, unknown>,
): Promise<void> {
  await publishEvent(event, payload);
  await publishEvent('dashboard.updated', { reason: event, orderId: payload.id ?? null });
}

/** Internal control messages (not forwarded to clients as-is). */
export async function publishAdminRevoked(adminId: string): Promise<void> {
  try {
    await redis().publish(REALTIME_CHANNEL, JSON.stringify({ event: 'internal.admin.revoked', payload: { adminId }, at: new Date().toISOString() }));
  } catch (err) {
    logger.warn({ err: { message: (err as Error).message } }, 'Failed to publish admin revocation');
  }
}
