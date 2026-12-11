import { Composer, InlineKeyboard } from 'grammy';
import { miniAppUrl } from '../../config/env.js';
import { getSettings } from '../settings/settings.service.js';
import { escapeHtml } from '../telegram/format.js';
import type { BotContext } from '../telegram/context.js';
import { ensureTelegramUser } from './telegram-users.service.js';
import { getOwnOrder, listOwnOrders } from './client-orders.service.js';
import { formatClientOrder, formatOrderList, trackKeyboard } from './client-format.js';

type Ctx = BotContext;

const html = { parse_mode: 'HTML' as const, link_preview_options: { is_disabled: true } };

function send(ctx: Ctx, text: string, keyboard?: InlineKeyboard | { remove_keyboard: true }) {
  return ctx.reply(text, { ...html, reply_markup: keyboard });
}

function tgId(ctx: Ctx): bigint {
  return BigInt(ctx.from!.id);
}

function appKeyboard(label = '📱 Open Shop'): InlineKeyboard {
  const kb = new InlineKeyboard();
  if (miniAppUrl) kb.webApp(label, miniAppUrl);
  return kb;
}

export async function showWelcome(ctx: Ctx): Promise<void> {
  const settings = await getSettings();
  const text = [
    `👋 Welcome to <b>${escapeHtml(settings.business.companyName)}</b>`,
    '',
    '<b>3D Printing Studio</b>',
    'Turn your ideas into physical objects.',
    '',
    miniAppUrl ? 'Open our Mini App to place and track your orders.' : 'Use our website to place and track your orders.',
  ].join('\n');
  await send(ctx, text, appKeyboard('🖨 Open Shop'));
}

export async function showMyOrders(ctx: Ctx): Promise<void> {
  const { items, total } = await listOwnOrders(tgId(ctx), 1, 10);
  if (items.length === 0) {
    await send(ctx, '📦 <b>My Orders</b>\n\nYou have no orders yet.', appKeyboard('🖨 Place an order'));
    return;
  }
  const tz = (await getSettings()).business.timezone;
  const kb = new InlineKeyboard();
  items.forEach((o, i) => {
    kb.text(`#${o.orderNumber}`, `m:view:${o.orderNumber}`);
    if (i % 4 === 3) kb.row();
  });
  if (miniAppUrl) kb.row().webApp('📱 Open Shop', miniAppUrl);
  await send(ctx, formatOrderList(items, total, tz), kb);
}

export async function showOwnOrder(ctx: Ctx, orderNumber: number): Promise<void> {
  const tz = (await getSettings()).business.timezone;
  const order = await getOwnOrder(tgId(ctx), orderNumber);
  const kb = new InlineKeyboard().text('🔄 Refresh', `m:track:${order.orderNumber}`).text('📦 My Orders', 'm:orders');
  if (miniAppUrl) kb.row().webApp('📱 Open in app', `${miniAppUrl}/#/orders/${order.orderNumber}`);
  await send(ctx, formatClientOrder(order, tz), kb);
}

export function createCommerceComposer(): Composer<Ctx> {
  const composer = new Composer<Ctx>();
  const pm = composer.chatType('private');

  pm.use(async (ctx, next) => {
    if (ctx.from && !ctx.from.is_bot) ctx.tgUser = await ensureTelegramUser(ctx.from);
    await next();
  });

  // ── Menu (stateless) ──
  pm.callbackQuery(/^m:([a-z]{2,8})(?::(\d{1,9}))?$/, async (ctx) => {
    const [, action, arg] = ctx.match as RegExpMatchArray;
    await ctx.answerCallbackQuery().catch(() => undefined);
    switch (action) {
      case 'menu':
        return showWelcome(ctx);
      case 'orders':
        return showMyOrders(ctx);
      case 'view':
      case 'track':
        if (!arg) return showMyOrders(ctx);
        return showOwnOrder(ctx, Number(arg));
      case 'about': {
        const b = (await getSettings()).business;
        const text = [
          `ℹ️ <b>${escapeHtml(b.companyName)}</b>`,
          '',
          escapeHtml(b.about ?? 'We print your 3D models in PLA, PETG, ABS and more — from prototypes to finished parts.'),
        ].join('\n');
        return send(ctx, text, new InlineKeyboard().text('🏠 Menu', 'm:menu'));
      }
      case 'support': {
        const b = (await getSettings()).business;
        const lines = [
          '💬 <b>Support</b>',
          '',
          ...(b.supportTelegram ? [`Telegram: @${escapeHtml(b.supportTelegram)}`] : []),
          ...(b.contactEmail ? [`E-mail: ${escapeHtml(b.contactEmail)}`] : []),
          ...(b.contactPhone ? [`Phone: ${escapeHtml(b.contactPhone)}`] : []),
          '',
          'Questions about an order? Mention its number (e.g. #1024).',
        ];
        const kb = new InlineKeyboard();
        if (b.supportTelegram) kb.url('✉️ Write to us', `https://t.me/${b.supportTelegram}`).row();
        kb.text('🏠 Menu', 'm:menu');
        return send(ctx, lines.join('\n'), kb);
      }
      default:
        return showWelcome(ctx);
    }
  });

  // ── Any other message in private chat → point to Mini App ──
  pm.on(['message:text', 'message:document', 'message:photo', 'message:video', 'message:audio', 'message:voice', 'message:sticker', 'message:contact'], async (ctx, next) => {
    if (ctx.message && 'text' in ctx.message && ctx.message.text?.startsWith('/')) return next();
    if (ctx.actor) return next();
    await send(
      ctx,
      miniAppUrl
        ? '📱 Use our Mini App to place orders and manage them.'
        : 'Please use our website to place orders.',
      appKeyboard(),
    );
  });

  return composer;
}
