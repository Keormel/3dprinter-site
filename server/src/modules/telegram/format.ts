import { InlineKeyboard } from 'grammy';
import type { OrderSource, OrderStatus } from '../../generated/prisma/enums.js';
import { networkName } from '../web3/networks.js';

/**
 * Telegram message formatting for admins (HTML parse mode). Every value that originates
 * from a client is HTML-escaped, so user input can never inject markup or links.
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
  IN_PRODUCTION: '🖨 In production',
  COMPLETED: '✅ Completed',
  SHIPPED: '📦 Shipped',
  CANCELLED: '❌ Cancelled',
};

export const SOURCE_LABELS: Record<OrderSource, string> = {
  WEBSITE: 'Website',
  TELEGRAM_WEB3: 'Telegram',
};

export interface OrderForMessage {
  orderNumber: number;
  status: OrderStatus;
  source: OrderSource;
  telegramUserId: bigint | null;
  customerComment: string | null;
  createdAt: Date;
  client: {
    name: string;
    email: string | null;
    phone: string | null;
    telegramUsername: string | null;
    wallet?: { address: string; chainId: number; isVerified: boolean } | null;
  };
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

export function formatDateTime(date: Date, timeZone = 'Europe/Chisinau'): string {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(date);
}

export function fileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** 0x1234…5678 */
export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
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

function telegramLine(order: OrderForMessage): string | null {
  const handle = order.client.telegramUsername ? `@${escapeHtml(order.client.telegramUsername)}` : null;
  if (order.telegramUserId) return `Telegram: ${handle ?? '—'} (ID <code>${order.telegramUserId}</code>)`;
  return handle ? `Telegram: ${handle}` : null;
}

function walletLine(order: OrderForMessage): string | null {
  if (order.source !== 'TELEGRAM_WEB3') return null;
  const w = order.client.wallet;
  if (!w?.isVerified) return 'Wallet: not linked';
  return `Wallet: <code>${escapeHtml(shortAddress(w.address))}</code> (${escapeHtml(networkName(w.chainId))}, verified)`;
}

function clientLines(order: OrderForMessage): string[] {
  return [
    `Name: ${escapeHtml(order.client.name)}`,
    ...(order.client.email ? [`Email: ${escapeHtml(order.client.email)}`] : []),
    ...(order.client.phone ? [`Phone: ${escapeHtml(order.client.phone)}`] : []),
    ...[telegramLine(order), walletLine(order)].filter((l): l is string => Boolean(l)),
  ];
}

export function formatNewOrderMessage(order: OrderForMessage, timeZone?: string): string {
  const header = order.source === 'TELEGRAM_WEB3'
    ? [`💎 <b>NEW WEB3 ORDER #${order.orderNumber}</b>`, 'Source: Telegram (TELEGRAM_WEB3)']
    : [`🌐 <b>NEW WEBSITE ORDER #${order.orderNumber}</b>`, 'Source: Website (WEBSITE)'];
  const lines = [
    ...header,
    '',
    '👤 <b>CLIENT</b>',
    ...clientLines(order),
    '',
    '🖨 <b>PRINT DETAILS</b>',
    ...printDetails(order),
    '',
    '📁 <b>FILES</b>',
    ...(order.files.length ? order.files.map((f) => `${escapeHtml(f.originalName)} (${fileSize(f.fileSize)})`) : ['—']),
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
    `Source: ${SOURCE_LABELS[order.source]}`,
    `Created: ${formatDateTime(order.createdAt, timeZone)}`,
    '',
    ...clientLines(order).map((l, i) => (i === 0 ? `👤 ${l.replace(/^Name: /, '')}` : l)),
    '',
    ...printDetails(order),
    '',
    `📁 ${order.files.length ? order.files.map((f) => escapeHtml(f.originalName)).join(', ') : '—'}`,
  ];
  if (order.customerComment) lines.push('', `📝 ${escapeHtml(order.customerComment.slice(0, 1500))}`);
  return lines.join('\n');
}

export function formatContact(order: OrderForMessage): string {
  return [
    `📞 <b>Contact for #${order.orderNumber}</b>`,
    `Name: ${escapeHtml(order.client.name)}`,
    `Email: ${order.client.email ? escapeHtml(order.client.email) : '—'}`,
    `Phone: ${order.client.phone ? escapeHtml(order.client.phone) : '—'}`,
    telegramLine(order) ?? 'Telegram: —',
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
 * Admin callback data format: "o:<action>:<orderNumber>[:<arg>]" (max 64 bytes).
 *   v=view a=accept r=reject rc=reject-confirm c=contact s=status-menu st=set-status x=cancel
 */
export function orderKeyboard(orderNumber: number): InlineKeyboard {
  return new InlineKeyboard()
    .text('📂 View Order', `o:v:${orderNumber}`)
    .row()
    .text('✅ Accept', `o:a:${orderNumber}`)
    .text('❌ Reject', `o:r:${orderNumber}`)
    .row()
    .text('🔄 Change Status', `o:s:${orderNumber}`)
    .text('📞 Contact Client', `o:c:${orderNumber}`);
}

export function orderCardKeyboard(orderNumber: number, adminUrl?: string): InlineKeyboard {
  const kb = orderKeyboard(orderNumber);
  if (adminUrl?.startsWith('https://')) kb.row().url('🌐 Open in dashboard', adminUrl);
  return kb;
}
