import { InlineKeyboard } from 'grammy';
import { miniAppUrl } from '../../config/env.js';
import type { OrderStatus } from '../../generated/prisma/enums.js';
import { buildTimeline, PUBLIC_STATUS_LABELS } from '../orders/order-status.js';
import { escapeHtml, fileSize, formatDate } from '../telegram/format.js';
import type { ClientOrder } from './client-orders.service.js';

/**
 * Messages for Telegram clients (HTML). Only public data: statuses, the client's own
 * order details — never admin comments, notes or names of staff.
 */

export const QUALITY_LABELS: Record<string, string> = {
  DRAFT: 'Draft', STANDARD: 'Standard', HIGH: 'High', ULTRA: 'Ultra',
};

const TIMELINE_ICON = { done: '✓', current: '●', pending: '○', skipped: '–' } as const;

export function timelineLines(status: OrderStatus, reached: OrderStatus[]): string[] {
  const lines = buildTimeline(status, reached).map((s) => `${TIMELINE_ICON[s.state]} ${s.label.en}`);
  if (status === 'CANCELLED') lines.push('✕ Cancelled');
  return lines;
}

export function trackKeyboard(orderNumber: number): InlineKeyboard {
  const kb = new InlineKeyboard().text('📦 Track My Order', `m:track:${orderNumber}`);
  if (miniAppUrl) kb.row().webApp('📱 Open in app', `${miniAppUrl}/#/orders/${orderNumber}`);
  return kb;
}

export function formatClientStatusUpdate(order: {
  orderNumber: number;
  status: OrderStatus;
  statusHistory: { newStatus: OrderStatus }[];
}): string {
  return [
    `🔔 <b>Order #${order.orderNumber} update</b>`,
    '',
    `Status: <b>${escapeHtml(PUBLIC_STATUS_LABELS[order.status].en)}</b>`,
    '',
    '<b>Timeline</b>',
    ...timelineLines(order.status, order.statusHistory.map((h) => h.newStatus)),
  ].join('\n');
}

function itemLines(order: ClientOrder): string[] {
  return order.items.flatMap((i, idx) => [
    ...(order.items.length > 1 ? [`<b>Item ${idx + 1}</b>`] : []),
    `Material: ${escapeHtml(i.material)}`,
    `Color: ${escapeHtml(i.color)}`,
    `Quantity: ${i.quantity}`,
    `Quality: ${escapeHtml(QUALITY_LABELS[i.printQuality] ?? i.printQuality)} · ${i.layerHeight}mm · infill ${i.infillPercentage}%`,
  ]);
}

export function formatClientOrder(order: ClientOrder, timeZone?: string): string {
  return [
    `📦 <b>ORDER #${order.orderNumber}</b>`,
    `Created: ${formatDate(order.createdAt, timeZone)}`,
    `Production: <b>${escapeHtml(order.statusLabel.en)}</b>`,
    '',
    ...itemLines(order),
    ...(order.files.length ? [`Model: ${order.files.map((f) => escapeHtml(f.name)).join(', ')}`] : []),
    '',
    '<b>Timeline</b>',
    ...order.timeline.map((s) => `${TIMELINE_ICON[s.state]} ${s.label.en}`),
    ...(order.status === 'CANCELLED' ? ['✕ Cancelled'] : []),
  ].join('\n');
}

export function formatOrderList(orders: ClientOrder[], total: number, timeZone?: string): string {
  if (orders.length === 0) return '📦 <b>My Orders</b>\n\nYou have no orders yet.';
  const lines = orders.map((o) => {
    const first = o.items[0];
    const what = first ? `${escapeHtml(first.material)} ×${o.items.reduce((s, i) => s + i.quantity, 0)}` : '—';
    return `<b>#${o.orderNumber}</b> · ${formatDate(o.createdAt, timeZone)} · ${what} · ${escapeHtml(o.statusLabel.en)}`;
  });
  return ['📦 <b>My Orders</b>', '', ...lines, ...(total > orders.length ? ['', `Showing the latest ${orders.length} of ${total}.`] : [])].join('\n');
}

