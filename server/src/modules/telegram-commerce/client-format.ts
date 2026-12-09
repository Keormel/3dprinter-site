import { InlineKeyboard } from 'grammy';
import { miniAppUrl } from '../../config/env.js';
import type { OrderStatus } from '../../generated/prisma/enums.js';
import { buildTimeline, PUBLIC_STATUS_LABELS } from '../orders/order-status.js';
import { QUALITY_LAYER_HEIGHT, POST_PROCESSING_OPTIONS } from '../orders/order-items.js';
import { escapeHtml, fileSize, formatDate, shortAddress } from '../telegram/format.js';
import { networkName } from '../web3/networks.js';
import type { ClientOrder } from './client-orders.service.js';
import type { DraftData } from './session.service.js';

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

export function welcomeText(brand: string): string {
  return [
    `👋 Welcome to <b>${escapeHtml(brand)}</b>`,
    '',
    '<b>3D Printing Studio</b>',
    'Turn your ideas into physical objects.',
    '',
    'Choose an action:',
  ].join('\n');
}

/** Stateless menu callbacks: "m:<action>[:<arg>]". */
export function mainMenuKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('🖨 Order 3D Print', 'm:order')
    .row()
    .text('📦 My Orders', 'm:orders')
    .text('💳 My Wallet', 'm:wallet')
    .row()
    .text('ℹ️ About', 'm:about')
    .text('💬 Support', 'm:support');
}

export const CLIENT_HELP = [
  '<b>How to order</b>',
  '1. Press 🖨 <b>Order 3D Print</b>',
  '2. Send your 3D model as a file (STL, 3MF, OBJ, STEP, STP)',
  '3. Choose material, color and print settings',
  '4. Confirm — our team reviews the model and contacts you here',
  '',
  '/start — main menu',
  '/cancel — cancel the current order draft',
].join('\n');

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

export function formatWallet(wallet: { address: string; chainId: number; verifiedAt: Date | null } | null): string {
  if (!wallet) {
    return [
      '💳 <b>My Wallet</b>',
      '',
      'No wallet linked.',
      'You can link an EVM wallet (MetaMask, Coinbase Wallet, any WalletConnect wallet) by signing a message — '
        + 'we never ask for your seed phrase or private keys.',
    ].join('\n');
  }
  return [
    '💳 <b>My Wallet</b>',
    '',
    `Address: <code>${escapeHtml(wallet.address)}</code>`,
    `Network: ${escapeHtml(networkName(wallet.chainId))}`,
    `Status: verified${wallet.verifiedAt ? ` (${formatDate(wallet.verifiedAt)})` : ''}`,
    '',
    `Short: ${escapeHtml(shortAddress(wallet.address))}`,
  ].join('\n');
}

export function formatDraftSummary(d: DraftData, contact: { name: string; email: string | null; phone: string | null }): string {
  const quality = d.printQuality ?? 'STANDARD';
  const post = (d.postProcessing ?? []).map((p) => POST_PROCESSING_OPTIONS[p] ?? p);
  return [
    '🧾 <b>ORDER SUMMARY</b>',
    '',
    `Model: ${d.file ? `${escapeHtml(d.file.name)} (${fileSize(d.file.size)})` : '—'}`,
    `Material: ${escapeHtml(d.material?.name ?? '—')}`,
    `Color: ${escapeHtml(d.color?.name ?? '—')}`,
    `Quantity: ${d.quantity ?? 1}`,
    `Quality: ${QUALITY_LABELS[quality]} · ${QUALITY_LAYER_HEIGHT[quality]}mm`,
    `Infill: ${d.infillPercentage ?? 20}%`,
    `Post-processing: ${post.length ? escapeHtml(post.join(', ')) : '—'}`,
    `Comment: ${d.comment ? escapeHtml(d.comment.slice(0, 500)) : '—'}`,
    '',
    `Contact: ${[contact.name, contact.email, contact.phone].filter(Boolean).map(escapeHtml).join(' · ')}`,
    '',
    '💬 After you submit, our team reviews the model and contacts you here in Telegram.',
  ].join('\n');
}
