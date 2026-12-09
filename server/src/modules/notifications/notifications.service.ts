import type { InlineKeyboard } from 'grammy';
import { prisma, Prisma, type Db, isUniqueViolation } from '../../database/prisma.js';
import { telegramAdminIds, telegramConfigured, env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';
import { Errors } from '../../lib/errors.js';
import type { Actor } from '../../common/http/types.js';
import type { NotificationType, OrderStatus } from '../../generated/prisma/enums.js';
import { getSettings } from '../settings/settings.service.js';
import { audit } from '../audit/audit.service.js';
import { publishEvent } from '../../websocket/events.js';
import { enqueueNotification } from './queue.js';
import { formatNewOrderMessage, formatStatusChangedMessage, orderCardKeyboard } from '../telegram/format.js';
import { formatClientStatusUpdate, trackKeyboard } from '../telegram-commerce/client-format.js';

/** Minimal Telegram client surface (satisfied by grammY's `Api`). Injected for testability. */
export interface TelegramSender {
  sendMessage(
    chatId: number | string,
    text: string,
    other?: { parse_mode?: 'HTML'; reply_markup?: InlineKeyboard; link_preview_options?: { is_disabled: boolean } },
  ): Promise<{ message_id: number }>;
}

/** Thrown when delivery must not be retried (e.g. bot blocked by every admin). */
export class PermanentDeliveryError extends Error {}

/** Thrown when a retry should happen after a specific delay (Telegram 429). */
export class RetryLaterError extends Error {
  constructor(message: string, public readonly retryAfterMs: number) {
    super(message);
  }
}

interface TelegramLikeError {
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number };
  message?: string;
}

export function classifyTelegramError(err: unknown): 'permanent' | 'retry' | { retryAfterMs: number } {
  const e = err as TelegramLikeError;
  if (e?.error_code === 429) return { retryAfterMs: ((e.parameters?.retry_after ?? 5) + 1) * 1000 };
  // 400 (chat not found, bad request) and 403 (bot blocked / kicked) will not fix themselves.
  if (e?.error_code === 400 || e?.error_code === 403 || e?.error_code === 401 || e?.error_code === 404) return 'permanent';
  return 'retry';
}

function dedupeKey(type: NotificationType, ref: string): string {
  return `${type}:${ref}:TELEGRAM`;
}

async function telegramEnabled(): Promise<boolean> {
  if (!telegramConfigured || telegramAdminIds.length === 0) return false;
  return (await getSettings()).notifications.telegramEnabled;
}

/** Status update for the client who placed a Telegram order (sent to their own chat only). */
export async function createClientStatusNotification(
  tx: Db,
  args: { orderId: string; historyId: string; chatId: bigint; to: OrderStatus },
): Promise<string | null> {
  if (!telegramConfigured) return null;
  if (!(await getSettings()).notifications.notifyClientsOnStatusChange) return null;
  const n = await tx.notification.create({
    data: {
      orderId: args.orderId,
      type: 'CLIENT_ORDER_STATUS',
      channel: 'TELEGRAM',
      recipientChatId: args.chatId,
      dedupeKey: dedupeKey('CLIENT_ORDER_STATUS', args.historyId),
      payload: { to: args.to },
    },
  });
  return n.id;
}

/** Creates the outbox row for a new order inside the order transaction. */
export async function createOrderCreatedNotification(tx: Db, orderId: string): Promise<string | null> {
  if (!(await telegramEnabled())) return null;
  const n = await tx.notification.create({
    data: { orderId, type: 'ORDER_CREATED', channel: 'TELEGRAM', dedupeKey: dedupeKey('ORDER_CREATED', orderId) },
  });
  return n.id;
}

export async function createStatusChangedNotification(
  tx: Db,
  args: { orderId: string; historyId: string; from: OrderStatus | null; to: OrderStatus; actorLabel: string },
): Promise<string | null> {
  if (!(await telegramEnabled())) return null;
  if (!(await getSettings()).notifications.notifyOnStatusChange) return null;
  const n = await tx.notification.create({
    data: {
      orderId: args.orderId,
      type: 'ORDER_STATUS_CHANGED',
      channel: 'TELEGRAM',
      dedupeKey: dedupeKey('ORDER_STATUS_CHANGED', args.historyId),
      payload: { from: args.from, to: args.to, actorLabel: args.actorLabel },
    },
  });
  return n.id;
}

/** Called after the business transaction commits. Never throws. */
export async function dispatchNotifications(ids: (string | null | undefined)[]): Promise<void> {
  for (const id of ids) {
    if (!id) continue;
    await enqueueNotification(id);
    const n = await prisma.notification.findUnique({ where: { id }, select: { id: true, type: true, orderId: true, status: true } }).catch(() => null);
    if (n) await publishEvent('notification.created', n);
  }
}

async function buildMessage(notificationId: string): Promise<{ text: string; keyboard?: InlineKeyboard } | null> {
  const n = await prisma.notification.findUnique({
    where: { id: notificationId },
    include: {
      order: {
        include: {
          client: { include: { wallet: true } },
          items: true,
          files: { where: { status: 'UPLOADED' } },
          statusHistory: { select: { newStatus: true } },
        },
      },
    },
  });
  if (!n?.order) return null;

  if (n.type === 'CLIENT_ORDER_STATUS') {
    // Client message: public status and timeline only — never internal comments or admin names.
    return { text: formatClientStatusUpdate(n.order), keyboard: trackKeyboard(n.order.orderNumber) };
  }

  const settings = await getSettings();
  const adminUrl = `${env.FRONTEND_URL.replace(/\/$/, '')}/admin/orders/${n.order.id}`;

  if (n.type === 'ORDER_CREATED') {
    return {
      text: formatNewOrderMessage(n.order, settings.business.timezone),
      keyboard: orderCardKeyboard(n.order.orderNumber, adminUrl),
    };
  }
  const payload = n.payload as { from: OrderStatus | null; to: OrderStatus; actorLabel: string };
  return {
    text: formatStatusChangedMessage(n.order.orderNumber, payload.from, payload.to, payload.actorLabel),
    keyboard: orderCardKeyboard(n.order.orderNumber, adminUrl),
  };
}

export type DeliveryOutcome = 'sent' | 'already_sent' | 'skipped';

/**
 * Delivers one notification to every configured admin chat. Chats that already
 * received it (TelegramDelivery rows) are skipped, so retries never duplicate messages.
 * Throws to signal BullMQ to retry; throws PermanentDeliveryError to stop retrying.
 */
export async function deliverNotification(
  notificationId: string,
  sender: TelegramSender,
  adminChatIds: bigint[] = telegramAdminIds,
): Promise<DeliveryOutcome> {
  const claimed = await prisma.notification.updateMany({
    where: { id: notificationId, status: { in: ['PENDING', 'FAILED', 'PROCESSING'] } },
    data: { status: 'PROCESSING', attempts: { increment: 1 } },
  });
  if (claimed.count === 0) {
    const n = await prisma.notification.findUnique({ where: { id: notificationId }, select: { status: true } });
    return n?.status === 'SENT' ? 'already_sent' : 'skipped';
  }

  const message = await buildMessage(notificationId);
  if (!message) {
    await prisma.notification.update({ where: { id: notificationId }, data: { status: 'FAILED', lastError: 'Order not found' } });
    throw new PermanentDeliveryError('Order for notification not found');
  }

  const recipient = await prisma.notification.findUnique({ where: { id: notificationId }, select: { recipientChatId: true } });
  const chatIds = recipient?.recipientChatId ? [recipient.recipientChatId] : adminChatIds;
  const delivered = await prisma.telegramDelivery.findMany({ where: { notificationId }, select: { chatId: true } });
  const deliveredSet = new Set(delivered.map((d) => d.chatId.toString()));
  const pending = chatIds.filter((id) => !deliveredSet.has(id.toString()));

  const errors: string[] = [];
  let retryAfterMs = 0;
  let permanentFailures = 0;

  for (const chatId of pending) {
    try {
      const sent = await sender.sendMessage(chatId.toString(), message.text, {
        parse_mode: 'HTML',
        reply_markup: message.keyboard,
        link_preview_options: { is_disabled: true },
      });
      try {
        await prisma.telegramDelivery.create({ data: { notificationId, chatId, messageId: sent.message_id } });
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
      }
    } catch (err) {
      const kind = classifyTelegramError(err);
      const text = `chat ${chatId}: ${(err as TelegramLikeError).description ?? (err as Error).message}`;
      errors.push(text);
      if (kind === 'permanent') permanentFailures++;
      else if (typeof kind === 'object') retryAfterMs = Math.max(retryAfterMs, kind.retryAfterMs);
      logger.warn({ notificationId, chatId: chatId.toString(), kind, error: text }, 'Telegram delivery failed');
    }
  }

  if (errors.length === 0) {
    await prisma.notification.update({
      where: { id: notificationId },
      data: { status: 'SENT', sentAt: new Date(), lastError: null },
    });
    return 'sent';
  }

  const lastError = errors.join('; ').slice(0, 2000);
  if (permanentFailures === errors.length) {
    await prisma.notification.update({ where: { id: notificationId }, data: { status: 'FAILED', lastError } });
    throw new PermanentDeliveryError(lastError);
  }
  await prisma.notification.update({ where: { id: notificationId }, data: { status: 'PENDING', lastError } });
  if (retryAfterMs > 0) throw new RetryLaterError(lastError, retryAfterMs);
  throw new Error(lastError);
}

/** Marks a notification as failed after BullMQ exhausted all attempts. */
export async function markNotificationFailed(notificationId: string, error: string): Promise<void> {
  await prisma.notification.updateMany({
    where: { id: notificationId, status: { not: 'SENT' } },
    data: { status: 'FAILED', lastError: error.slice(0, 2000) },
  });
}

/**
 * Outbox sweeper: re-enqueues notifications that were committed but never queued
 * (e.g. Redis was down when the order was created), or got stuck in PROCESSING.
 */
export async function sweepPendingNotifications(): Promise<number> {
  const stale = new Date(Date.now() - 60_000);
  const rows = await prisma.notification.findMany({
    where: {
      OR: [
        { status: 'PENDING', updatedAt: { lt: stale } },
        { status: 'PROCESSING', updatedAt: { lt: new Date(Date.now() - 10 * 60_000) } },
      ],
    },
    select: { id: true },
    take: 200,
    orderBy: { createdAt: 'asc' },
  });
  for (const row of rows) await enqueueNotification(row.id);
  return rows.length;
}

// ───────────── Admin API ─────────────

export async function listNotifications(q: { status?: string; page: number; pageSize: number }) {
  const where: Prisma.NotificationWhereInput = q.status ? { status: q.status as never } : {};
  const [total, rows] = await Promise.all([
    prisma.notification.count({ where }),
    prisma.notification.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      include: { order: { select: { orderNumber: true } }, _count: { select: { deliveries: true } } },
    }),
  ]);
  return {
    total,
    items: rows.map((n) => ({
      id: n.id,
      type: n.type,
      channel: n.channel,
      status: n.status,
      attempts: n.attempts,
      lastError: n.lastError,
      sentAt: n.sentAt,
      createdAt: n.createdAt,
      orderId: n.orderId,
      orderNumber: n.order?.orderNumber ?? null,
      deliveredChats: n._count.deliveries,
    })),
  };
}

export async function retryNotification(id: string, actor: Actor): Promise<{ queued: boolean }> {
  const n = await prisma.notification.findUnique({ where: { id } });
  if (!n) throw Errors.notFound('NOTIFICATION_NOT_FOUND', 'Notification not found');
  if (n.status === 'SENT') throw Errors.conflict('NOTIFICATION_ALREADY_SENT', 'Notification was already delivered');
  await prisma.notification.update({ where: { id }, data: { status: 'PENDING' } });
  await audit(actor, { action: 'notification.retry', entityType: 'notification', entityId: id });
  const queued = await enqueueNotification(id, { force: true });
  if (!queued) throw Errors.unavailable('QUEUE_UNAVAILABLE', 'Notification queue is unavailable; it will be retried automatically');
  return { queued };
}
