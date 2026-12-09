import type { z } from 'zod';
import { prisma, Prisma } from '../../database/prisma.js';
import { Errors } from '../../lib/errors.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import type { Actor } from '../../common/http/types.js';
import { canSetStatus } from '../../common/auth/permissions.js';
import { audit } from '../audit/audit.service.js';
import { publishOrderEvent } from '../../websocket/events.js';
import { findMaterial } from '../materials/materials.service.js';
import { toPublicUpload } from '../uploads/uploads.service.js';
import { STATUS_TRANSITIONS } from './order-status.js';
import { trackingUrl } from './orders.service.js';
import type { OrderListQuery, UpdateOrderBody } from './orders.schemas.js';
import type { OrderStatus } from '../../generated/prisma/enums.js';

type ListQuery = z.output<typeof OrderListQuery>;

function startOfDay(value: string): Date {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00.000Z`) : new Date(value);
}
function endOfDay(value: string): Date {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T23:59:59.999Z`) : new Date(value);
}

export async function buildOrderWhere(q: Omit<ListQuery, 'page' | 'pageSize'>): Promise<Prisma.OrderWhereInput> {
  const and: Prisma.OrderWhereInput[] = [{ deletedAt: null }];

  if (q.status?.length) and.push({ status: { in: q.status as OrderStatus[] } });
  if (q.source?.length) and.push({ source: { in: q.source } });
  if (q.clientId) and.push({ clientId: q.clientId });
  if (q.dateFrom) and.push({ createdAt: { gte: startOfDay(q.dateFrom) } });
  if (q.dateTo) and.push({ createdAt: { lte: endOfDay(q.dateTo) } });

  if (q.materialId) {
    const material = await findMaterial(q.materialId);
    // Unknown material → no results (not an error, to keep filtering UX simple).
    and.push({ items: { some: { materialId: material?.id ?? '00000000-0000-0000-0000-000000000000' } } });
  }

  if (q.search) {
    const term = q.search.trim();
    const numeric = /^#?(\d{1,9})$/.exec(term);
    const or: Prisma.OrderWhereInput[] = [
      { client: { name: { contains: term, mode: 'insensitive' } } },
      { client: { email: { contains: term, mode: 'insensitive' } } },
      { client: { phone: { contains: term } } },
      { client: { telegramUsername: { contains: term.replace(/^@/, ''), mode: 'insensitive' } } },
    ];
    if (numeric) or.unshift({ orderNumber: Number(numeric[1]) });
    and.push({ OR: or });
  }
  return { AND: and };
}

const listInclude = {
  client: { select: { id: true, name: true, email: true, phone: true, telegramUsername: true } },
  items: { select: { materialNameSnapshot: true, quantity: true } },
  _count: { select: { files: true } },
} satisfies Prisma.OrderInclude;

type ListRow = Prisma.OrderGetPayload<{ include: typeof listInclude }>;

export function toOrderSummary(o: ListRow) {
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    status: o.status,
    source: o.source,
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
    client: o.client,
    materials: [...new Set(o.items.map((i) => i.materialNameSnapshot))],
    totalQuantity: o.items.reduce((s, i) => s + i.quantity, 0),
    fileCount: o._count.files,
  };
}

export async function listOrders(q: ListQuery) {
  const where = await buildOrderWhere(q);
  const [total, rows] = await Promise.all([
    prisma.order.count({ where }),
    prisma.order.findMany({
      where,
      include: listInclude,
      orderBy: [{ [q.sortBy]: q.sortOrder }, { orderNumber: 'desc' }],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
  ]);
  return { total, items: rows.map(toOrderSummary) };
}

const historyInclude = { changedBy: { select: { id: true, name: true } } } satisfies Prisma.OrderStatusHistoryInclude;

function toHistory(h: Prisma.OrderStatusHistoryGetPayload<{ include: typeof historyInclude }>) {
  return {
    id: h.id,
    oldStatus: h.oldStatus,
    newStatus: h.newStatus,
    actorType: h.actorType,
    actorLabel: h.actorLabel,
    changedBy: h.changedBy,
    comment: h.comment,
    createdAt: h.createdAt,
  };
}

export async function getOrderDetail(id: string, viewerRole?: Parameters<typeof canSetStatus>[0]) {
  const o = await prisma.order.findFirst({
    where: { id, deletedAt: null },
    include: {
      client: {
        select: {
          id: true, name: true, email: true, phone: true, telegramUsername: true,
          wallet: { select: { address: true, chainId: true, verifiedAt: true, isVerified: true } },
        },
      },
      items: true,
      files: { orderBy: { createdAt: 'asc' } },
      notes: { orderBy: { createdAt: 'desc' }, include: { admin: { select: { id: true, name: true } } } },
      statusHistory: { orderBy: { createdAt: 'asc' }, include: historyInclude },
    },
  });
  if (!o) throw Errors.notFound('ORDER_NOT_FOUND', 'Order not found');

  return {
    id: o.id,
    orderNumber: o.orderNumber,
    status: o.status,
    source: o.source,
    telegramUserId: o.telegramUserId?.toString() ?? null,
    wallet: o.client.wallet?.isVerified
      ? { address: o.client.wallet.address, chainId: o.client.wallet.chainId, verifiedAt: o.client.wallet.verifiedAt }
      : null,
    customerComment: o.customerComment,
    adminComment: o.adminComment,
    completedAt: o.completedAt,
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
    allowedTransitions: STATUS_TRANSITIONS[o.status].filter((s) => !viewerRole || canSetStatus(viewerRole, s)),
    client: {
      id: o.client.id, name: o.client.name, email: o.client.email, phone: o.client.phone, telegramUsername: o.client.telegramUsername,
    },
    items: o.items.map((i) => ({
      id: i.id,
      materialId: i.materialId,
      materialName: i.materialNameSnapshot,
      color: i.color,
      quantity: i.quantity,
      printQuality: i.printQuality,
      infillPercentage: i.infillPercentage,
      layerHeight: Number(i.layerHeight),
      additionalOptions: i.additionalOptions as Record<string, unknown>,
    })),
    files: o.files.map(toPublicUpload),
    notes: o.notes.map((n) => ({ id: n.id, content: n.content, createdAt: n.createdAt, admin: n.admin })),
    statusHistory: o.statusHistory.map(toHistory),
  };
}

export async function updateOrder(id: string, body: z.output<typeof UpdateOrderBody>, actor: Actor) {
  const result = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findFirst({ where: { id, deletedAt: null } });
    if (!order) throw Errors.notFound('ORDER_NOT_FOUND', 'Order not found');
    const updated = await tx.order.update({ where: { id }, data: { adminComment: body.adminComment } });
    await audit(actor, { action: 'order.update', entityType: 'order', entityId: id, metadata: { fields: Object.keys(body) } }, tx);
    return updated;
  });

  await publishOrderEvent('order.updated', {
    id: result.id,
    orderNumber: result.orderNumber,
    status: result.status,
    updatedAt: result.updatedAt,
    fields: Object.keys(body),
  });
  return getOrderDetail(id, actor.role);
}

/** Soft delete — keeps history, files and audit trail intact. */
export async function deleteOrder(id: string, actor: Actor): Promise<void> {
  const order = await prisma.$transaction(async (tx) => {
    const existing = await tx.order.findFirst({ where: { id, deletedAt: null } });
    if (!existing) throw Errors.notFound('ORDER_NOT_FOUND', 'Order not found');
    await tx.order.update({ where: { id }, data: { deletedAt: new Date() } });
    await audit(actor, { action: 'order.delete', entityType: 'order', entityId: id, metadata: { orderNumber: existing.orderNumber, status: existing.status } }, tx);
    return existing;
  });
  await publishOrderEvent('order.deleted', { id, orderNumber: order.orderNumber });
}

export async function addNote(orderId: string, content: string, actor: Actor) {
  if (!actor.adminId) throw Errors.forbidden('Notes require an admin account');
  const note = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findFirst({ where: { id: orderId, deletedAt: null }, select: { id: true } });
    if (!order) throw Errors.notFound('ORDER_NOT_FOUND', 'Order not found');
    const n = await tx.adminNote.create({
      data: { orderId, adminId: actor.adminId!, content },
      include: { admin: { select: { id: true, name: true } } },
    });
    await audit(actor, { action: 'order.note_add', entityType: 'order', entityId: orderId, metadata: { noteId: n.id } }, tx);
    return n;
  });
  await publishOrderEvent('order.updated', { id: orderId, fields: ['notes'] });
  return { id: note.id, content: note.content, createdAt: note.createdAt, admin: note.admin };
}

export async function getHistory(orderId: string) {
  const order = await prisma.order.findFirst({ where: { id: orderId, deletedAt: null }, select: { id: true } });
  if (!order) throw Errors.notFound('ORDER_NOT_FOUND', 'Order not found');
  const rows = await prisma.orderStatusHistory.findMany({ where: { orderId }, orderBy: { createdAt: 'asc' }, include: historyInclude });
  return rows.map(toHistory);
}

/** Issues a new tracking link (the old one stops working). Used when a client lost theirs. */
export async function rotateTrackingToken(orderId: string, actor: Actor) {
  const token = randomToken(24);
  await prisma.$transaction(async (tx) => {
    const order = await tx.order.findFirst({ where: { id: orderId, deletedAt: null }, select: { id: true } });
    if (!order) throw Errors.notFound('ORDER_NOT_FOUND', 'Order not found');
    await tx.order.update({ where: { id: orderId }, data: { trackingTokenHash: sha256(token) } });
    await audit(actor, { action: 'order.tracking_link_rotate', entityType: 'order', entityId: orderId }, tx);
  });
  return { trackingToken: token, trackingUrl: trackingUrl(token) };
}

// ───────────── CSV export ─────────────

const CSV_COLUMNS = [
  'orderNumber', 'createdAt', 'status', 'source', 'clientName', 'clientEmail', 'clientPhone', 'clientTelegram',
  'materials', 'totalQuantity', 'fileCount', 'completedAt',
] as const;

/** Escapes a CSV cell and neutralizes spreadsheet formula injection (=, +, -, @ …). */
export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const MAX_EXPORT_ROWS = 50_000;

/** Streams matching orders as CSV rows in batches (keeps memory flat for large exports). */
export async function* exportOrdersCsv(q: Omit<ListQuery, 'page' | 'pageSize'>): AsyncGenerator<string> {
  const where = await buildOrderWhere(q);
  yield '﻿' + CSV_COLUMNS.join(',') + '\r\n';
  let cursor: string | undefined;
  let exported = 0;
  while (exported < MAX_EXPORT_ROWS) {
    const rows = await prisma.order.findMany({
      where,
      include: listInclude,
      orderBy: [{ [q.sortBy]: q.sortOrder }, { id: 'asc' }],
      take: 500,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    });
    if (rows.length === 0) break;
    for (const o of rows) {
      const s = toOrderSummary(o);
      yield [
        s.orderNumber, s.createdAt, s.status, s.source, s.client.name, s.client.email, s.client.phone,
        s.client.telegramUsername ? `@${s.client.telegramUsername}` : null,
        s.materials.join(' / '), s.totalQuantity, s.fileCount, o.completedAt,
      ].map(csvCell).join(',') + '\r\n';
    }
    exported += rows.length;
    cursor = rows[rows.length - 1]!.id;
    if (rows.length < 500) break;
  }
}
