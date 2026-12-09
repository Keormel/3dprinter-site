import { prisma, Prisma } from '../../database/prisma.js';
import { Errors } from '../../lib/errors.js';
import { stableHash } from '../../lib/crypto.js';
import { placeOrder, type CreateOrderResult } from '../orders/orders.service.js';
import type { OrderItemValue } from '../orders/order-items.js';
import { buildTimeline, PUBLIC_STATUS_LABELS } from '../orders/order-status.js';
import type { FileReference } from '../uploads/uploads.service.js';
import { getTelegramUser } from './telegram-users.service.js';

/**
 * Orders placed by Telegram clients (bot dialogue or Mini App). They go through the same
 * placeOrder() as website orders — one orders table, one admin dashboard — with
 * source = TELEGRAM_WEB3 and the Telegram account recorded for ownership checks.
 */
export async function createTelegramOrder(input: {
  telegramUserId: bigint;
  items: OrderItemValue[];
  files: FileReference[];
  comment?: string;
  idempotencyKey: string;
}): Promise<CreateOrderResult> {
  const user = await getTelegramUser(input.telegramUserId);
  if (!user) throw Errors.notFound('TELEGRAM_USER_NOT_FOUND', 'Telegram user not found');
  const tg = input.telegramUserId.toString();
  return placeOrder({
    owner: { source: 'TELEGRAM_WEB3', clientId: user.clientId, telegramUserId: input.telegramUserId, clientName: user.client.name },
    items: input.items,
    files: input.files,
    comment: input.comment,
    idempotency: {
      // Scoped per Telegram user: another user can never replay someone else's response.
      scope: `telegram.orders.create:${tg}`,
      key: input.idempotencyKey,
      requestHash: stableHash({
        items: input.items,
        files: input.files.map((f) => f.uploadId),
        comment: input.comment ?? null,
      }),
    },
  });
}

const clientOrderInclude = {
  items: true,
  files: { where: { status: 'UPLOADED' as const }, select: { originalName: true, fileSize: true } },
  statusHistory: { orderBy: { createdAt: 'asc' as const }, select: { newStatus: true, createdAt: true } },
} satisfies Prisma.OrderInclude;

type ClientOrderRow = Prisma.OrderGetPayload<{ include: typeof clientOrderInclude }>;

/** Client-facing order view: no internal comments, admin names, notes or ids of other entities. */
export function toClientOrder(o: ClientOrderRow) {
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    source: o.source,
    status: o.status,
    statusLabel: PUBLIC_STATUS_LABELS[o.status],
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
    comment: o.customerComment,
    items: o.items.map((i) => ({
      material: i.materialNameSnapshot,
      color: i.color,
      quantity: i.quantity,
      printQuality: i.printQuality,
      layerHeight: Number(i.layerHeight),
      infillPercentage: i.infillPercentage,
      postProcessing: ((i.additionalOptions as { postProcessing?: string[] })?.postProcessing ?? []),
    })),
    files: o.files.map((f) => ({ name: f.originalName, size: f.fileSize })),
    timeline: buildTimeline(o.status, o.statusHistory.map((h) => h.newStatus)),
    history: o.statusHistory.map((h) => ({ status: h.newStatus, label: PUBLIC_STATUS_LABELS[h.newStatus], at: h.createdAt })),
  };
}

export type ClientOrder = ReturnType<typeof toClientOrder>;

export async function listOwnOrders(telegramUserId: bigint, page = 1, pageSize = 10) {
  const where: Prisma.OrderWhereInput = { telegramUserId, deletedAt: null };
  const [total, rows] = await Promise.all([
    prisma.order.count({ where }),
    prisma.order.findMany({
      where, include: clientOrderInclude, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize,
    }),
  ]);
  return { total, items: rows.map(toClientOrder) };
}

/**
 * Accepts an order number or UUID. Orders of other users are reported as "not found",
 * so their existence cannot be probed.
 */
export async function getOwnOrder(telegramUserId: bigint, ref: string | number): Promise<ClientOrder> {
  const text = String(ref).replace(/^#/, '');
  const where: Prisma.OrderWhereInput = /^\d{1,9}$/.test(text)
    ? { orderNumber: Number(text) }
    : /^[0-9a-f-]{36}$/i.test(text) ? { id: text } : { id: '00000000-0000-0000-0000-000000000000' };
  const order = await prisma.order.findFirst({ where: { ...where, telegramUserId, deletedAt: null }, include: clientOrderInclude });
  if (!order) throw Errors.notFound('ORDER_NOT_FOUND', 'Order not found');
  return toClientOrder(order);
}
