import { InlineKeyboard } from 'grammy';
import type { OrderStatus } from '../../generated/prisma/enums.js';
import { formatMoney } from '../../lib/money.js';

/**
 * Telegram message formatting (HTML parse mode). Every value that originates from a
 * client is HTML-escaped, so user input can never inject markup or links.
 */
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const STATUS_LABELS: Record<OrderStatus, string> = {
  NEW: '🆕 New',
  REVIEWING: '🔍 Reviewing',
  QUOTED: '💬 Quoted',
  AWAITING_PAYMENT: '⏳ Awaiting payment',
  PAID: '💳 Paid',
  IN_PRODUCTION: '🖨 In production',
  COMPLETED: '✅ Completed',
  SHIPPED: '📦 Shipped',
  CANCELLED: '❌ Cancelled',
};

export interface OrderForMessage {
  orderNumber: number;
  status: OrderStatus;
  currency: string;
  estimatedPrice: { toString(): string };
  finalPrice: { toString(): string } | null;
  customerComment: string | null;
  createdAt: Date;
  client: { name: string; email: string; phone: string | null; telegramUsername: string | null };
  items: {
    materialNameSnapshot: string;
    color: string;
    quantity: number;
    printQuality: string;
    layerHeight: { toString(): string };
    infillPercentage: number;
  }[];
  files: { originalName: string; fileSize: number }[];
}

export function formatDate(date: Date, timeZone = 'Europe/Chisinau'): string {
  return new Intl.DateTimeFormat('ru-RU', { timeZone, day: '2-digit', month: '2-digit', year: 'numeric' }).format(date);
}

function formatDateTime(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(date);
}

function fileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function printDetails(order: OrderForMessage): string[] {
  return order.items.flatMap((item, i) => [
    ...(order.items.length > 1 ? [`<b>Item ${i + 1}</b>`] : []),
    `Material: ${escapeHtml(item.materialNameSnapshot)}`,
    `Color: ${escapeHtml(item.color)}`,
    `Quantity: ${item.quantity}`,
    `Quality: ${escapeHtml(item.printQuality)} · ${Number(item.layerHeight.toString())}mm · infill ${item.infillPercentage}%`,
  ]);
}

export function formatNewOrderMessage(order: OrderForMessage, timeZone?: string): string {
  const lines = [
    `🔔 <b>NEW ORDER #${order.orderNumber}</b>`,
    '',
    '👤 <b>CLIENT</b>',
    `Name: ${escapeHtml(order.client.name)}`,
    `Email: ${escapeHtml(order.client.email)}`,
    ...(order.client.phone ? [`Phone: ${escapeHtml(order.client.phone)}`] : []),
    ...(order.client.telegramUsername ? [`Telegram: @${escapeHtml(order.client.telegramUsername)}`] : []),
    '',
    '🖨 <b>PRINT DETAILS</b>',
    ...printDetails(order),
    '',
    '📁 <b>FILES</b>',
    ...(order.files.length ? order.files.map((f) => `${escapeHtml(f.originalName)} (${fileSize(f.fileSize)})`) : ['—']),
    '',
    '💰 <b>PRICE</b>',
    `Estimated: ${escapeHtml(formatMoney(order.estimatedPrice, order.currency))}`,
    ...(order.finalPrice ? [`Final: ${escapeHtml(formatMoney(order.finalPrice, order.currency))}`] : []),
  ];
  if (order.customerComment) {
    lines.push('', '📝 <b>COMMENT</b>', escapeHtml(order.customerComment.slice(0, 1500)));
  }
  lines.push('', '📅 <b>DATE</b>', formatDate(order.createdAt, timeZone));
  return lines.join('\n');
}

export function formatOrderDetails(order: OrderForMessage, timeZone = 'Europe/Chisinau'): string {
  const lines = [
    `📂 <b>ORDER #${order.orderNumber}</b>`,
    `Status: ${STATUS_LABELS[order.status]}`,
    `Created: ${formatDateTime(order.createdAt, timeZone)}`,
    '',
    `👤 ${escapeHtml(order.client.name)}`,
    '',
    ...printDetails(order),
    '',
    `📁 ${order.files.length ? order.files.map((f) => escapeHtml(f.originalName)).join(', ') : '—'}`,
    '',
    `💰 Estimated: ${escapeHtml(formatMoney(order.estimatedPrice, order.currency))}`,
    `💶 Final: ${order.finalPrice ? escapeHtml(formatMoney(order.finalPrice, order.currency)) : 'not set'}`,
  ];
  if (order.customerComment) lines.push('', `📝 ${escapeHtml(order.customerComment.slice(0, 1500))}`);
  return lines.join('\n');
}

export function formatContact(order: OrderForMessage): string {
  return [
    `📞 <b>Contact for #${order.orderNumber}</b>`,
    `Name: ${escapeHtml(order.client.name)}`,
    `Email: ${escapeHtml(order.client.email)}`,
    `Phone: ${order.client.phone ? escapeHtml(order.client.phone) : '—'}`,
    `Telegram: ${order.client.telegramUsername ? `@${escapeHtml(order.client.telegramUsername)}` : '—'}`,
  ].join('\n');
}

export function formatStatusChangedMessage(
  orderNumber: number,
  from: OrderStatus | null,
  to: OrderStatus,
  actorLabel: string,
): string {
  return [
    `🔄 <b>ORDER #${orderNumber}</b>`,
    `${from ? `${STATUS_LABELS[from]} → ` : ''}${STATUS_LABELS[to]}`,
    `By: ${escapeHtml(actorLabel)}`,
  ].join('\n');
}

/**
 * Callback data format: "o:<action>:<orderNumber>[:<arg>]" (max 64 bytes).
 *   v=view a=accept r=reject rc=reject-confirm p=set-price pc=price-confirm
 *   c=contact s=status-menu st=set-status x=cancel
 */
export function orderKeyboard(orderNumber: number): InlineKeyboard {
  return new InlineKeyboard()
    .text('📂 View Order', `o:v:${orderNumber}`)
    .row()
    .text('✅ Accept Order', `o:a:${orderNumber}`)
    .text('❌ Reject Order', `o:r:${orderNumber}`)
    .row()
    .text('💰 Set Price', `o:p:${orderNumber}`)
    .text('📞 Contact Client', `o:c:${orderNumber}`)
    .row()
    .text('🔄 Change Status', `o:s:${orderNumber}`);
}

export function orderCardKeyboard(orderNumber: number, adminUrl?: string): InlineKeyboard {
  const kb = orderKeyboard(orderNumber);
  if (adminUrl?.startsWith('https://')) kb.row().url('🌐 Open in dashboard', adminUrl);
  return kb;
}
