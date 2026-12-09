import { Bot, InlineKeyboard, type BotError, type Context } from 'grammy';
import { prisma } from '../../database/prisma.js';
import { AppError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { formatMoney, toMoney } from '../../lib/money.js';
import type { Actor } from '../../common/http/types.js';
import { canSetStatus } from '../../common/auth/permissions.js';
import type { AdminRole, OrderStatus } from '../../generated/prisma/enums.js';
import { changeOrderStatus } from '../orders/order-status.service.js';
import { setFinalPrice } from '../orders/orders.admin.service.js';
import { ACTIVE_STATUSES, ORDER_STATUSES, STATUS_TRANSITIONS } from '../orders/order-status.js';
import { getDashboard } from '../analytics/analytics.service.js';
import { getSettings } from '../settings/settings.service.js';
import { escapeHtml, formatContact, formatOrderDetails, orderKeyboard, STATUS_LABELS } from './format.js';
import type { BotStateStore } from './state-store.js';

/**
 * Admin Telegram bot. Only Telegram user IDs from TELEGRAM_ADMIN_IDS may use it.
 * All order changes go through the same services as the REST API, so validation,
 * status history, audit log and dashboard real-time updates are identical.
 */

/** Bot identity as accepted by the grammY constructor. */
export type BotInfo = NonNullable<NonNullable<ConstructorParameters<typeof Bot>[1]>['botInfo']>;

export interface BotOptions {
  adminIds: bigint[];
  state: BotStateStore;
  /** Pre-set bot identity (skips getMe; used in tests). */
  botInfo?: BotInfo;
}

interface BotContext extends Context {
  actor?: Actor;
}

const PRICE_RE = /^\d{1,7}([.,]\d{1,2})?$/;
export const MAX_PRICE = 1_000_000;

/** Parses an admin-typed price ("45", "45.5", "45,50"). Returns cents or an error message. */
export function parsePrice(input: string): { cents: number } | { error: string } {
  const text = input.trim().replace(/\s+/g, '').replace(/^€|€$/g, '');
  if (!PRICE_RE.test(text)) return { error: 'Invalid format. Send a number like 45 or 45.50' };
  const value = toMoney(text.replace(',', '.'));
  if (value.lessThanOrEqualTo(0)) return { error: 'Price must be greater than zero' };
  if (value.greaterThan(MAX_PRICE)) return { error: `Price must not exceed ${MAX_PRICE}` };
  return { cents: value.times(100).toNumber() };
}

const centsToString = (cents: number) => (cents / 100).toFixed(2);

const orderInclude = { client: true, items: true, files: { where: { status: 'UPLOADED' as const } } };

async function findOrder(orderNumber: number) {
  return prisma.order.findFirst({ where: { orderNumber, deletedAt: null }, include: orderInclude });
}

async function resolveActor(ctx: Context, adminIds: Set<string>): Promise<Actor | null> {
  const from = ctx.from;
  if (!from || !adminIds.has(String(from.id))) return null;
  const linked = await prisma.admin.findUnique({ where: { telegramUserId: BigInt(from.id) } });
  if (linked && !linked.isActive) return null;
  const handle = from.username ? ` @${from.username}` : '';
  return {
    type: 'TELEGRAM',
    adminId: linked?.id ?? null,
    // Allow-listed Telegram users without a linked account act with ADMIN rights.
    role: (linked?.role ?? 'ADMIN') as AdminRole,
    label: linked ? `${linked.email} (telegram)` : `telegram:${from.id}${handle}`,
  };
}

function orderLine(o: { orderNumber: number; status: OrderStatus; currency: string; estimatedPrice: { toString(): string }; finalPrice: { toString(): string } | null; client: { name: string } }) {
  const price = formatMoney(o.finalPrice ?? o.estimatedPrice, o.currency);
  return `#${o.orderNumber} · ${STATUS_LABELS[o.status]} · ${escapeHtml(o.client.name)} · ${escapeHtml(price)}${o.finalPrice ? '' : ' (est.)'}`;
}

function listKeyboard(orderNumbers: number[]): InlineKeyboard {
  const kb = new InlineKeyboard();
  orderNumbers.forEach((n, i) => {
    kb.text(`#${n}`, `o:v:${n}`);
    if (i % 4 === 3) kb.row();
  });
  return kb;
}

const HELP = [
  '<b>3D Print admin bot</b>',
  '',
  '/orders — active orders',
  '/new — new orders awaiting review',
  '/order &lt;number&gt; — order details, e.g. <code>/order 1024</code>',
  '/stats — statistics (last 30 days)',
  '/cancel — cancel the current input',
  '/help — this message',
].join('\n');

async function handleBotError(err: BotError<BotContext>): Promise<void> {
  const e = err.error;
  if (e instanceof AppError) {
    await err.ctx.reply(`⚠️ ${escapeHtml(e.message)}`, { parse_mode: 'HTML' }).catch(() => undefined);
    return;
  }
  logger.error({ err: e, updateId: err.ctx.update.update_id }, 'Telegram bot handler error');
  await err.ctx.reply('⚠️ Something went wrong. Please try again.').catch(() => undefined);
}

export function createBot(token: string, options: BotOptions): Bot<BotContext> {
  const bot = new Bot<BotContext>(token, options.botInfo ? { botInfo: options.botInfo } : {});
  const allowed = new Set(options.adminIds.map(String));
  const state = options.state;

  // ── Authorization: every update from a non-admin is rejected here. ──
  bot.use(async (ctx, next) => {
    const actor = await resolveActor(ctx, allowed);
    if (!actor) {
      logger.warn({ telegramUserId: ctx.from?.id }, 'Unauthorized Telegram access attempt');
      if (ctx.callbackQuery) await ctx.answerCallbackQuery({ text: '⛔ Access denied' }).catch(() => undefined);
      else if (ctx.chat?.type === 'private') await ctx.reply('⛔ Access denied.').catch(() => undefined);
      return;
    }
    ctx.actor = actor;
    await next();
  });

  // Everything after authorization runs inside an error boundary, so business errors
  // (invalid transition, locked price …) become a readable reply in polling and webhook mode.
  const handlers = bot.errorBoundary(handleBotError);

  const reply = (ctx: BotContext, text: string, keyboard?: InlineKeyboard) =>
    ctx.reply(text, { parse_mode: 'HTML', reply_markup: keyboard, link_preview_options: { is_disabled: true } });

  async function sendOrderCard(ctx: BotContext, orderNumber: number) {
    const order = await findOrder(orderNumber);
    if (!order) return reply(ctx, `Order #${orderNumber} not found.`);
    const tz = (await getSettings()).business.timezone;
    return reply(ctx, formatOrderDetails(order, tz), orderKeyboard(order.orderNumber));
  }

  async function sendList(ctx: BotContext, statuses: OrderStatus[], title: string) {
    const orders = await prisma.order.findMany({
      where: { deletedAt: null, status: { in: statuses } },
      orderBy: { createdAt: 'desc' },
      take: 15,
      include: { client: { select: { name: true } } },
    });
    if (orders.length === 0) return reply(ctx, `${title}\n\nNo orders.`);
    return reply(ctx, [title, '', ...orders.map(orderLine)].join('\n'), listKeyboard(orders.map((o) => o.orderNumber)));
  }

  async function applyStatus(ctx: BotContext, orderNumber: number, status: OrderStatus, successText: string) {
    const order = await findOrder(orderNumber);
    if (!order) return reply(ctx, `Order #${orderNumber} not found.`);
    await changeOrderStatus(order.id, status, ctx.actor!, { comment: 'via Telegram' });
    return reply(ctx, `${successText} #${orderNumber}: ${STATUS_LABELS[order.status]} → ${STATUS_LABELS[status]}`);
  }

  // ── Commands ──
  handlers.command(['start', 'help'], (ctx) => reply(ctx, HELP));
  handlers.command('orders', (ctx) => sendList(ctx, ACTIVE_STATUSES, '📋 <b>Active orders</b>'));
  handlers.command('new', (ctx) => sendList(ctx, ['NEW'], '🆕 <b>New orders</b>'));
  handlers.command('order', async (ctx) => {
    const n = Number(ctx.match.trim().replace(/^#/, ''));
    if (!Number.isInteger(n) || n <= 0) return reply(ctx, 'Usage: <code>/order 1024</code>');
    return sendOrderCard(ctx, n);
  });
  handlers.command('stats', async (ctx) => {
    const d = await getDashboard({ period: '30d' });
    const t = d.totals;
    const byStatus = d.ordersByStatus.filter((s) => s.count > 0).map((s) => `  ${STATUS_LABELS[s.status as OrderStatus]}: ${s.count}`);
    return reply(ctx, [
      '📊 <b>Statistics — last 30 days</b>',
      '',
      `Orders: ${t.totalOrders}`,
      `New (now): ${t.newOrders}`,
      `In production (now): ${t.ordersInProduction}`,
      `Completed: ${t.completedOrders}`,
      `Revenue: ${escapeHtml(formatMoney(t.totalRevenue, d.currency))}`,
      `Awaiting payment (now): ${t.pendingPayments.count} · ${escapeHtml(formatMoney(t.pendingPayments.amount, d.currency))}`,
      ...(byStatus.length ? ['', 'By status:', ...byStatus] : []),
      ...(d.popularMaterials.length ? ['', `Top material: ${escapeHtml(d.popularMaterials[0]!.name)}`] : []),
    ].join('\n'));
  });
  handlers.command('cancel', async (ctx) => {
    await state.del(ctx.from!.id);
    return reply(ctx, 'Cancelled.');
  });

  // ── Inline buttons ──
  handlers.callbackQuery(/^o:([a-z]{1,2}):(\d{1,9})(?::([A-Z_]{1,20}|\d{1,12}))?$/, async (ctx) => {
    const [, action, num, arg] = ctx.match as RegExpMatchArray;
    const orderNumber = Number(num);
    await ctx.answerCallbackQuery().catch(() => undefined);

    switch (action) {
      case 'v':
        return sendOrderCard(ctx, orderNumber);

      case 'a':
        return applyStatus(ctx, orderNumber, 'REVIEWING', '✅ Accepted');

      case 'r':
        return reply(
          ctx,
          `Reject order #${orderNumber}? The order will be cancelled.`,
          new InlineKeyboard().text('❌ Yes, reject', `o:rc:${orderNumber}`).text('↩️ Keep', `o:x:${orderNumber}`),
        );

      case 'rc':
        return applyStatus(ctx, orderNumber, 'CANCELLED', '❌ Rejected');

      case 'c': {
        const order = await findOrder(orderNumber);
        if (!order) return reply(ctx, `Order #${orderNumber} not found.`);
        const kb = order.client.telegramUsername
          ? new InlineKeyboard().url('💬 Telegram', `https://t.me/${order.client.telegramUsername}`)
          : undefined;
        return reply(ctx, formatContact(order), kb);
      }

      case 'p': {
        const order = await findOrder(orderNumber);
        if (!order) return reply(ctx, `Order #${orderNumber} not found.`);
        await state.set(ctx.from.id, { action: 'set_price', orderId: order.id, orderNumber });
        return ctx.reply(
          `💰 Send the final price for order #${orderNumber} in ${order.currency} (e.g. <code>45.00</code>).\n`
            + `Estimated: ${escapeHtml(formatMoney(order.estimatedPrice, order.currency))}. /cancel to abort.`,
          { parse_mode: 'HTML', reply_markup: { force_reply: true, input_field_placeholder: '45.00' } },
        );
      }

      case 'pc': {
        const current = await state.get(ctx.from.id);
        const cents = Number(arg);
        if (!current || current.action !== 'set_price' || current.orderNumber !== orderNumber || current.pendingCents !== cents) {
          return reply(ctx, 'This confirmation has expired. Press 💰 Set Price again.');
        }
        await state.del(ctx.from.id);
        await setFinalPrice(current.orderId, centsToString(cents), ctx.actor!);
        const order = await findOrder(orderNumber);
        const next = order && STATUS_TRANSITIONS[order.status].includes('QUOTED') && canSetStatus(ctx.actor!.role!, 'QUOTED')
          ? new InlineKeyboard().text('💬 Mark as QUOTED', `o:st:${orderNumber}:QUOTED`)
          : undefined;
        return reply(ctx, `✅ Final price for #${orderNumber} set to ${escapeHtml(formatMoney(centsToString(cents), order?.currency ?? 'EUR'))}.`, next);
      }

      case 's': {
        const order = await findOrder(orderNumber);
        if (!order) return reply(ctx, `Order #${orderNumber} not found.`);
        const targets = STATUS_TRANSITIONS[order.status].filter((s) => canSetStatus(ctx.actor!.role!, s));
        if (targets.length === 0) return reply(ctx, `Order #${orderNumber} is ${STATUS_LABELS[order.status]} — no further status changes available.`);
        const kb = new InlineKeyboard();
        targets.forEach((s, i) => {
          kb.text(STATUS_LABELS[s], s === 'CANCELLED' ? `o:r:${orderNumber}` : `o:st:${orderNumber}:${s}`);
          if (i % 2 === 1) kb.row();
        });
        return reply(ctx, `Order #${orderNumber} is ${STATUS_LABELS[order.status]}. Choose the new status:`, kb);
      }

      case 'st': {
        if (!arg || !(ORDER_STATUSES as string[]).includes(arg)) return reply(ctx, 'Unknown status.');
        return applyStatus(ctx, orderNumber, arg as OrderStatus, '🔄 Updated');
      }

      case 'x':
        await state.del(ctx.from.id);
        return reply(ctx, 'Cancelled.');

      default:
        return reply(ctx, 'Unknown action.');
    }
  });

  // ── Step-by-step price input ──
  handlers.on('message:text', async (ctx) => {
    const current = await state.get(ctx.from.id);
    if (!current || current.action !== 'set_price') {
      return reply(ctx, 'Unknown command. /help');
    }
    const parsed = parsePrice(ctx.message.text);
    if ('error' in parsed) return reply(ctx, `⚠️ ${parsed.error}. Try again or /cancel.`);
    await state.set(ctx.from.id, { ...current, pendingCents: parsed.cents });
    return reply(
      ctx,
      `Set the final price of order #${current.orderNumber} to <b>${centsToString(parsed.cents)}</b>?`,
      new InlineKeyboard()
        .text('✅ Confirm', `o:pc:${current.orderNumber}:${parsed.cents}`)
        .text('✖️ Cancel', `o:x:${current.orderNumber}`),
    );
  });

  bot.catch(handleBotError);

  return bot;
}

export const BOT_COMMANDS = [
  { command: 'orders', description: 'Active orders' },
  { command: 'new', description: 'New orders' },
  { command: 'order', description: 'Order details: /order 1024' },
  { command: 'stats', description: 'Statistics' },
  { command: 'cancel', description: 'Cancel current input' },
  { command: 'help', description: 'Help' },
];
