import type { z } from 'zod';
import { prisma, Prisma, type Db, isUniqueViolation } from '../../database/prisma.js';
import { env } from '../../config/env.js';
import { Errors } from '../../lib/errors.js';
import { randomToken, sha256, stableHash } from '../../lib/crypto.js';
import { logger } from '../../lib/logger.js';
import { getSettings } from '../settings/settings.service.js';
import { attachUploads, type FileReference } from '../uploads/uploads.service.js';
import { createOrderCreatedNotification, dispatchNotifications } from '../notifications/notifications.service.js';
import { publishOrderEvent } from '../../websocket/events.js';
import { PUBLIC_STATUS_LABELS } from './order-status.js';
import { resolveItems, type OrderItemValue } from './order-items.js';
import type { ClientInput, CreateOrderBody } from './orders.schemas.js';
import type { OrderSource } from '../../generated/prisma/enums.js';

const IDEMPOTENCY_TTL_MS = 24 * 3_600_000;

export function trackingUrl(token: string): string {
  return `${env.FRONTEND_URL.replace(/\/$/, '')}/track/${token}`;
}

/**
 * Finds the client by e-mail or creates one. Existing contact data is only completed,
 * never overwritten, so an anonymous order cannot alter another client's details.
 */
async function findOrCreateClient(tx: Db, input: z.output<typeof ClientInput>) {
  const email = input.email.trim().toLowerCase();
  // Atomic insert: concurrent first orders from the same e-mail cannot collide, and no
  // unique-violation error is raised (which would abort the surrounding transaction).
  await tx.$executeRaw`
    INSERT INTO clients (id, name, email, phone, "telegramUsername", "createdAt", "updatedAt")
    VALUES (gen_random_uuid(), ${input.name}, ${email}, ${input.phone ?? null}, ${input.telegramUsername ?? null}, now(), now())
    ON CONFLICT (email) DO NOTHING`;
  const existing = await tx.client.findUniqueOrThrow({ where: { email } });
  const fill: Prisma.ClientUpdateInput = {};
  if (!existing.phone && input.phone) fill.phone = input.phone;
  if (!existing.telegramUsername && input.telegramUsername) fill.telegramUsername = input.telegramUsername;
  return Object.keys(fill).length ? tx.client.update({ where: { id: existing.id }, data: fill }) : existing;
}

interface StoredResponse {
  statusCode: number;
  body: Record<string, unknown>;
}

async function replayIdempotent(key: string, requestHash: string): Promise<StoredResponse | null> {
  const existing = await prisma.idempotencyKey.findUnique({ where: { key } });
  if (!existing || existing.statusCode === 0 || existing.expiresAt.getTime() < Date.now()) return null;
  if (existing.requestHash !== requestHash) {
    throw Errors.unprocessable(
      'IDEMPOTENCY_KEY_REUSED',
      'This Idempotency-Key was already used with a different request body',
    );
  }
  return { statusCode: existing.statusCode, body: existing.responseBody as Record<string, unknown> };
}

export interface CreateOrderResult {
  replayed: boolean;
  statusCode: number;
  body: Record<string, unknown>;
}

/** Who the order belongs to. */
export type OrderOwner =
  | { source: 'WEBSITE'; client: z.output<typeof ClientInput> }
  | { source: 'TELEGRAM_WEB3'; clientId: string; telegramUserId: bigint; clientName: string };

export interface OrderPlacement {
  owner: OrderOwner;
  items: OrderItemValue[];
  files: FileReference[];
  comment?: string;
  /** Idempotency scope + key. The scope keeps keys of different channels/users apart. */
  idempotency: { scope: string; key: string; requestHash: string };
}

/**
 * The single order-creation path for every channel (website, Telegram bot, Mini App).
 * In one transaction: client, order, items (with material snapshots), file attachments,
 * initial status history, notification outbox row and idempotency record.
 * Telegram/Redis problems never fail the order — delivery happens asynchronously.
 */
export async function placeOrder(p: OrderPlacement): Promise<CreateOrderResult> {
  const key = `${p.idempotency.scope}:${p.idempotency.key}`;
  const { requestHash } = p.idempotency;

  const replay = await replayIdempotent(key, requestHash);
  if (replay) return { replayed: true, ...replay };

  const settings = await getSettings();
  if (!settings.orders.acceptingOrders) {
    throw Errors.unavailable('ORDERS_PAUSED', 'We are not accepting new orders at the moment');
  }
  if (p.files.length > settings.orders.maxFilesPerOrder) {
    throw Errors.unprocessable('TOO_MANY_FILES', `At most ${settings.orders.maxFilesPerOrder} files per order`);
  }

  const resolved = await resolveItems(p.items);
  const trackingToken = randomToken(24);
  const source: OrderSource = p.owner.source;

  let created: {
    order: { id: string; orderNumber: number; status: string; createdAt: Date };
    response: StoredResponse;
    notificationId: string | null;
  };
  try {
    created = await prisma.$transaction(
      async (tx) => {
        // Claim the idempotency key first. A concurrent request with the same key blocks
        // here until this transaction finishes, then fails with a unique violation and
        // replays the stored response instead of creating a second order.
        await tx.idempotencyKey.create({
          data: { key, requestHash, statusCode: 0, responseBody: {}, expiresAt: new Date(Date.now() + IDEMPOTENCY_TTL_MS) },
        });

        const clientId = p.owner.source === 'WEBSITE' ? (await findOrCreateClient(tx, p.owner.client)).id : p.owner.clientId;

        const order = await tx.order.create({
          data: {
            clientId,
            source,
            telegramUserId: p.owner.source === 'TELEGRAM_WEB3' ? p.owner.telegramUserId : null,
            trackingTokenHash: sha256(trackingToken),
            customerComment: p.comment || null,
            items: {
              create: resolved.map((r) => ({
                materialId: r.material.id,
                materialNameSnapshot: r.material.name,
                color: r.input.color,
                quantity: r.input.quantity,
                printQuality: r.input.printQuality,
                infillPercentage: r.input.infillPercentage,
                layerHeight: r.layerHeight.toFixed(2),
                additionalOptions: { postProcessing: r.input.postProcessing },
              })),
            },
          },
        });

        const files = await attachUploads(tx, order.id, p.files);

        await tx.orderStatusHistory.create({
          data: {
            orderId: order.id, oldStatus: null, newStatus: 'NEW', actorType: 'CLIENT',
            actorLabel: p.owner.source === 'TELEGRAM_WEB3' ? `telegram-client:${p.owner.telegramUserId}` : 'client',
          },
        });

        const notificationId = await createOrderCreatedNotification(tx, order.id);

        const responseBody = {
          orderNumber: order.orderNumber,
          status: order.status,
          source,
          trackingToken,
          trackingUrl: trackingUrl(trackingToken),
          createdAt: order.createdAt.toISOString(),
          files: files.map((f) => ({ id: f.id, originalName: f.originalName, fileSize: f.fileSize, extension: f.extension })),
        };

        await tx.idempotencyKey.update({
          where: { key },
          data: { orderId: order.id, statusCode: 201, responseBody: responseBody as unknown as Prisma.InputJsonValue },
        });

        return { order, response: { statusCode: 201, body: responseBody }, notificationId };
      },
      { timeout: 15_000 },
    );
  } catch (err) {
    // A concurrent request with the same key committed first: return its result.
    if (isUniqueViolation(err)) {
      const again = await replayIdempotent(key, requestHash);
      if (again) return { replayed: true, ...again };
    }
    throw err;
  }

  logger.info({ orderId: created.order.id, orderNumber: created.order.orderNumber, source }, 'Order created');

  // Side effects after commit — failures here are logged, never surfaced to the client.
  await publishOrderEvent('order.created', {
    id: created.order.id,
    orderNumber: created.order.orderNumber,
    status: created.order.status,
    source,
    clientName: p.owner.source === 'WEBSITE' ? p.owner.client.name : p.owner.clientName,
    createdAt: created.order.createdAt,
  });
  await dispatchNotifications([created.notificationId]);

  return { replayed: false, ...created.response };
}

/** Website order (POST /api/v1/orders). */
export async function createOrder(
  body: z.output<typeof CreateOrderBody>,
  idempotencyKey: string,
): Promise<CreateOrderResult> {
  return placeOrder({
    owner: { source: 'WEBSITE', client: body.client },
    items: body.items,
    files: body.files,
    comment: body.comment,
    idempotency: { scope: 'orders.create', key: idempotencyKey, requestHash: stableHash(body) },
  });
}

/** Public tracking view: no internal ids, comments, admin data or other clients' data. */
export async function getOrderByTrackingToken(token: string) {
  const order = await prisma.order.findFirst({
    where: { trackingTokenHash: sha256(token), deletedAt: null },
    include: {
      items: true,
      files: { where: { status: 'UPLOADED' }, select: { originalName: true, fileSize: true } },
      statusHistory: { orderBy: { createdAt: 'asc' }, select: { newStatus: true, createdAt: true } },
    },
  });
  if (!order) throw Errors.notFound('ORDER_NOT_FOUND', 'Order not found');

  return {
    orderNumber: order.orderNumber,
    status: order.status,
    statusLabel: PUBLIC_STATUS_LABELS[order.status],
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    comment: order.customerComment,
    items: order.items.map((i) => ({
      material: i.materialNameSnapshot,
      color: i.color,
      quantity: i.quantity,
      printQuality: i.printQuality,
      layerHeight: Number(i.layerHeight),
      infillPercentage: i.infillPercentage,
      postProcessing: ((i.additionalOptions as { postProcessing?: string[] })?.postProcessing ?? []),
    })),
    files: order.files.map((f) => ({ name: f.originalName, size: f.fileSize })),
    history: order.statusHistory.map((h) => ({ status: h.newStatus, label: PUBLIC_STATUS_LABELS[h.newStatus], at: h.createdAt })),
  };
}
