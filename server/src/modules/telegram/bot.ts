import { Bot, InlineKeyboard, type BotError, type Context, type MiddlewareFn } from 'grammy';
import { prisma } from '../../database/prisma.js';
import { AppError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import type { Actor } from '../../common/http/types.js';
import { canSetStatus } from '../../common/auth/permissions.js';
import type { AdminRole, OrderStatus } from '../../generated/prisma/enums.js';
import { changeOrderStatus } from '../orders/order-status.service.js';
import { ACTIVE_STATUSES, ORDER_STATUSES, STATUS_TRANSITIONS } from '../orders/order-status.js';
import { getDashboard } from '../analytics/analytics.service.js';
import { getSettings } from '../settings/settings.service.js';
import {
  cancelDraft, createCommerceComposer, logDownloadFailure, showMyOrders, showOwnOrder, showWelcome, TELEGRAM_DOWNLOAD_LIMIT,
} from '../telegram-commerce/commerce.bot.js';
import { CLIENT_HELP } from '../telegram-commerce/client-format.js';
import { ensureTelegramUser } from '../telegram-commerce/telegram-users.service.js';
import type { BotContext } from './context.js';
import { escapeHtml, formatContact, formatOrderDetails, orderKeyboard, SOURCE_LABELS, STATUS_LABELS } from './format.js';

/**
 * One Telegram bot for everything:
 *  - admins (TELEGRAM_ADMIN_IDS): order notifications, order management, statistics;
 *  - clients (everyone else, private chats): menu, ordering, My Orders, tracking, wallet.
 * All order changes go through the same services as the REST API, so validation,
 * status history, audit log and dashboard real-time updates are identical.
 */

/** Bot identity as accepted by the grammY constructor. */
export type BotInfo = NonNullable<NonNullable<ConstructorParameters<typeof Bot>[1]>['botInfo']>;

export interface BotOptions {
  adminIds: bigint[];
  /** Pre-set bot identity (skips getMe; used in tests). */
  botInfo?: BotInfo;
  /** Downloads a file sent to the bot. Defaults to the Bot API file endpoint. */
  downloadFile?: (fileId: string) => Promise<Buffer>;
}

const orderInclude = {
  client: { include: { wallet: true } },
  items: true,
  files: { where: { status: 'UPLOADED' as const } },
};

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

function orderLine(o: { orderNumber: number; status: OrderStatus; source: keyof typeof SOURCE_LABELS; client: { name: string } }) {
  return `#${o.orderNumber} · ${STATUS_LABELS[o.status]} · ${SOURCE_LABELS[o.source]} · ${escapeHtml(o.client.name)}`;
}

function listKeyboard(orderNumbers: number[]): InlineKeyboard {
  const kb = new InlineKeyboard();
  orderNumbers.forEach((n, i) => {
    kb.text(`#${n}`, `o:v:${n}`);
    if (i % 4 === 3) kb.row();
  });
  return kb;
}

const ADMIN_HELP = [
  '<b>3D Print admin bot</b>',
  '',
  '/orders — active orders',
  '/new — new orders awaiting review',
  '/order &lt;number&gt; — order details, e.g. <code>/order 1024</code>',
  '/stats — statistics (last 30 days)',
  '/help — this message',
  '',
  'Clients use this same bot to place orders; you receive every order here.',
].join('\n');

async function handleBotError(err: BotError<BotContext>): Promise<void> {
  const e = err.error;
  if (e instanceof AppError) {
    await err.ctx.reply(`⚠️ ${escapeHtml(e.message)}`, { parse_mode: 'HTML' }).catch(() => undefined);
    return;
  }
  logger.error({ err: e, updateId: err.ctx.update.update_id }, 'Telegram bot handler error');
  await err.ctx.reply('⚠️ Something went wrong. Your progress is saved — please try again or press /start.').catch(() => undefined);
}

/** Downloads a file through the Bot API. The token-bearing URL is never logged. */
function botApiDownloader(bot: Bot<BotContext>, token: string) {
  return async (fileId: string): Promise<Buffer> => {
    try {
      const file = await bot.api.getFile(fileId);
      if (!file.file_path) throw new Error('Telegram returned no file path');
      if (file.file_size && file.file_size > TELEGRAM_DOWNLOAD_LIMIT) {
        throw new AppError(422, 'FILE_TOO_LARGE', 'File is too large to be received through Telegram');
      }
      const res = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`, { signal: AbortSignal.timeout(120_000) });
      if (!res.ok) throw new Error(`Telegram file download failed with HTTP ${res.status}`);
      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length > TELEGRAM_DOWNLOAD_LIMIT) throw new AppError(422, 'FILE_TOO_LARGE', 'File is too large');
      return buffer;
    } catch (err) {
      if (err instanceof AppError) throw err;
      logDownloadFailure(err, fileId);
      throw new AppError(502, 'TELEGRAM_DOWNLOAD_FAILED', 'Could not download the file from Telegram, please send it again');
    }
  };
}

export function createBot(token: string, options: BotOptions): Bot<BotContext> {
  const bot = new Bot<BotContext>(token, options.botInfo ? { botInfo: options.botInfo } : {});
  const allowed = new Set(options.adminIds.map(String));

  // Identify admins; everyone else is treated as a client.
  bot.use(async (ctx, next) => {
    ctx.actor = (await resolveActor(ctx, allowed)) ?? undefined;
    await next();
  });

  // Everything runs inside an error boundary, so business errors (invalid transition …)
  // become a readable reply in polling and webhook mode.
  const handlers = bot.errorBoundary(handleBotError);

  const requireAdmin: MiddlewareFn<BotContext> = async (ctx, next) => {
    if (ctx.actor) return next();
    logger.warn({ telegramUserId: ctx.from?.id }, 'Unauthorized Telegram admin access attempt');
    if (ctx.callbackQuery) await ctx.answerCallbackQuery({ text: '⛔ Access denied' }).catch(() => undefined);
    else await ctx.reply('⛔ Access denied.').catch(() => undefined);
  };

  /** Loads the client profile for command handlers that run before the client composer. */
  const withClient: MiddlewareFn<BotContext> = async (ctx, next) => {
    if (ctx.from && !ctx.from.is_bot && ctx.chat?.type === 'private') ctx.tgUser = await ensureTelegramUser(ctx.from);
    await next();
  };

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
  handlers.command('start', withClient, async (ctx) => {
    if (ctx.actor) {
      return reply(ctx, ADMIN_HELP, new InlineKeyboard().text('🛍 Open client menu', 'm:menu'));
    }
    if (ctx.chat.type !== 'private') return reply(ctx, 'Please open a private chat with me to place an order.');
    return showWelcome(ctx);
  });
  handlers.command('help', (ctx) => reply(ctx, ctx.actor ? ADMIN_HELP : CLIENT_HELP));
  handlers.command('cancel', withClient, async (ctx) => {
    if (ctx.chat.type !== 'private') return;
    return cancelDraft(ctx);
  });

  // /orders and /order N: admins see all orders, clients see their own.
  handlers.command('orders', withClient, async (ctx) => {
    if (ctx.actor) return sendList(ctx, ACTIVE_STATUSES, '📋 <b>Active orders</b>');
    if (ctx.chat.type !== 'private') return;
    return showMyOrders(ctx);
  });
  handlers.command('order', withClient, async (ctx) => {
    const n = Number(ctx.match.trim().replace(/^#/, ''));
    if (!Number.isInteger(n) || n <= 0) return reply(ctx, 'Usage: <code>/order 1024</code>');
    if (ctx.actor) return sendOrderCard(ctx, n);
    if (ctx.chat.type !== 'private') return;
    return showOwnOrder(ctx, n);
  });
  handlers.command('new', requireAdmin, (ctx) => sendList(ctx, ['NEW'], '🆕 <b>New orders</b>'));
  handlers.command('stats', requireAdmin, async (ctx) => {
    const d = await getDashboard({ period: '30d' });
    const t = d.totals;
    const byStatus = d.ordersByStatus.filter((s) => s.count > 0).map((s) => `  ${STATUS_LABELS[s.status as OrderStatus]}: ${s.count}`);
    const bySource = d.ordersBySource.filter((s) => s.count > 0).map((s) => `  ${SOURCE_LABELS[s.source]}: ${s.count}`);
    return reply(ctx, [
      '📊 <b>Statistics — last 30 days</b>',
      '',
      `Orders: ${t.totalOrders}`,
      `New (now): ${t.newOrders}`,
      `Reviewing (now): ${t.ordersInReview}`,
      `In production (now): ${t.ordersInProduction}`,
      `Completed: ${t.completedOrders}`,
      `Cancelled: ${t.cancelledOrders}`,
      ...(bySource.length ? ['', 'By source:', ...bySource] : []),
      ...(byStatus.length ? ['', 'By status:', ...byStatus] : []),
      ...(d.popularMaterials.length ? ['', `Top material: ${escapeHtml(d.popularMaterials[0]!.name)}`] : []),
    ].join('\n'));
  });

  // ── Admin inline buttons ──
  handlers.callbackQuery(/^o:([a-z]{1,2}):(\d{1,9})(?::([A-Z_]{1,20}))?$/, requireAdmin, async (ctx) => {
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
        return reply(ctx, 'Cancelled.');

      default:
        return reply(ctx, 'Unknown action.');
    }
  });

  // ── Client side (private chats): menu, ordering flow, files, wallet ──
  handlers.use(createCommerceComposer({ downloadFile: options.downloadFile ?? botApiDownloader(bot, token) }));

  // ── Fallback for admins outside a client dialogue ──
  handlers.on('message:text', async (ctx) => {
    if (ctx.actor) await reply(ctx, 'Unknown command. /help');
  });

  bot.catch(handleBotError);

  return bot;
}

export const BOT_COMMANDS = [
  { command: 'start', description: 'Main menu' },
  { command: 'orders', description: 'My orders' },
  { command: 'cancel', description: 'Cancel the current order draft' },
  { command: 'help', description: 'Help' },
];

export const ADMIN_BOT_COMMANDS = [
  { command: 'orders', description: 'Active orders' },
  { command: 'new', description: 'New orders' },
  { command: 'order', description: 'Order details: /order 1024' },
  { command: 'stats', description: 'Statistics' },
  { command: 'start', description: 'Admin help & client menu' },
  { command: 'help', description: 'Help' },
];
