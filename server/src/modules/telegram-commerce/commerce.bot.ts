import { Composer, InlineKeyboard, Keyboard } from 'grammy';
import { env, miniAppUrl } from '../../config/env.js';
import { prisma } from '../../database/prisma.js';
import { AppError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import type { Actor } from '../../common/http/types.js';
import type { TelegramFlowState } from '../../generated/prisma/enums.js';
import { getSettings } from '../settings/settings.service.js';
import { findMaterial, listPublicMaterials, parseColors } from '../materials/materials.service.js';
import { PRINT_QUALITIES, POST_PROCESSING_OPTIONS, QUALITY_LAYER_HEIGHT } from '../orders/order-items.js';
import { cleanText, EmailInput, PhoneInput } from '../orders/orders.schemas.js';
import { storeVerifiedFile, validateUploadMeta } from '../uploads/uploads.service.js';
import { getWalletForClient, unlinkWallet } from '../web3/wallets.service.js';
import { escapeHtml } from '../telegram/format.js';
import type { BotContext } from '../telegram/context.js';
import { createTelegramOrder, getOwnOrder, listOwnOrders } from './client-orders.service.js';
import {
  CLIENT_HELP, formatClientOrder, formatDraftSummary, formatOrderList, formatWallet, mainMenuKeyboard, QUALITY_LABELS,
  trackKeyboard, welcomeText,
} from './client-format.js';
import { ensureTelegramUser, updateTelegramProfile } from './telegram-users.service.js';
import { hasActiveDraft, loadSession, newDraft, resetSession, transition, type DraftData, type Session } from './session.service.js';

/**
 * Client side of the Telegram bot: menu, step-by-step ordering (FSM), My Orders, tracking,
 * wallet section. Runs in private chats only. Every confirmed piece of data ends up in
 * PostgreSQL through the same services as the website and admin dashboard.
 *
 * Callback data:
 *   m:<action>[:<arg>]          stateless menu/read-only actions (safe to press any time)
 *   f:<revision>:<action>[:arg] ordering-flow actions; rejected unless <revision> is current
 */

/** Telegram Bot API only lets bots download files up to 20 MB. */
export const TELEGRAM_DOWNLOAD_LIMIT = 20 * 1024 * 1024;

export interface CommerceOptions {
  /** Downloads a file sent to the bot (getFile + file endpoint). Injected for tests. */
  downloadFile: (fileId: string) => Promise<Buffer>;
}

const QUANTITY_PRESETS = [1, 2, 3, 5, 10];
const INFILL_PRESETS = [10, 20, 40, 60, 100];
const MAX_COMMENT = 1000;

const BACK: Partial<Record<TelegramFlowState, TelegramFlowState>> = {
  ENTERING_EMAIL: 'ENTERING_NAME',
  ENTERING_PHONE: 'ENTERING_EMAIL',
  SELECTING_MATERIAL: 'WAITING_FOR_MODEL',
  SELECTING_COLOR: 'SELECTING_MATERIAL',
  CONFIGURING_PRINT: 'SELECTING_COLOR',
  ENTERING_QUANTITY: 'CONFIGURING_PRINT',
  REVIEWING_ORDER: 'CONFIGURING_PRINT',
  ENTERING_COMMENT: 'REVIEWING_ORDER',
};

type Ctx = BotContext;

const html = { parse_mode: 'HTML' as const, link_preview_options: { is_disabled: true } };

function send(ctx: Ctx, text: string, keyboard?: InlineKeyboard | Keyboard | { remove_keyboard: true }) {
  return ctx.reply(text, { ...html, reply_markup: keyboard });
}

function tgId(ctx: Ctx): bigint {
  return BigInt(ctx.from!.id);
}

function flowButton(kb: InlineKeyboard, label: string, s: Session, action: string, arg?: string | number) {
  return kb.text(label, `f:${s.revision}:${action}${arg !== undefined ? `:${arg}` : ''}`);
}

function navRow(kb: InlineKeyboard, s: Session, withBack = true): InlineKeyboard {
  kb.row();
  if (withBack) flowButton(kb, '⬅️ Back', s, 'bk');
  return flowButton(kb, '❌ Cancel', s, 'cx');
}

function contactOf(ctx: Ctx) {
  const c = ctx.tgUser!.client;
  return { name: c.name, email: c.email, phone: c.phone };
}

// ───────────── Rendering of each step ─────────────

async function configView(s: Session) {
  const d = s.data;
  const quality = d.printQuality ?? 'STANDARD';
  const text = [
    '⚙️ <b>Print configuration</b>',
    '',
    `Material: ${escapeHtml(d.material?.name ?? '—')} · ${escapeHtml(d.color?.name ?? '—')}`,
    `Quantity: <b>${d.quantity ?? 1}</b>`,
    `Quality: <b>${QUALITY_LABELS[quality]}</b> (${QUALITY_LAYER_HEIGHT[quality]} mm)`,
    `Infill: <b>${d.infillPercentage ?? 20}%</b>`,
    `Post-processing: ${(d.postProcessing ?? []).map((p) => POST_PROCESSING_OPTIONS[p]).join(', ') || '—'}`,
    '',
    'Adjust the values and press <b>Continue</b>.',
  ].join('\n');
  const kb = new InlineKeyboard();
  for (const q of QUANTITY_PRESETS) flowButton(kb, `${d.quantity === q ? '• ' : ''}${q} pcs`, s, 'q', q);
  flowButton(kb, '✏️ Other', s, 'qc').row();
  for (const q of PRINT_QUALITIES) flowButton(kb, `${quality === q ? '• ' : ''}${QUALITY_LABELS[q]}`, s, 'ql', q);
  kb.row();
  for (const i of INFILL_PRESETS) flowButton(kb, `${d.infillPercentage === i ? '• ' : ''}${i}%`, s, 'in', i);
  kb.row();
  Object.entries(POST_PROCESSING_OPTIONS).forEach(([code, name], idx) => {
    flowButton(kb, `${(d.postProcessing ?? []).includes(code) ? '☑️' : '⬜️'} ${name}`, s, 'pp', code);
    if (idx % 2 === 1) kb.row();
  });
  flowButton(kb.row(), '✅ Continue', s, 'cd');
  navRow(kb, s);
  return { text, kb };
}

async function render(ctx: Ctx, s: Session): Promise<void> {
  const d = s.data;
  switch (s.state) {
    case 'ENTERING_NAME': {
      const kb = new InlineKeyboard();
      flowButton(kb, `Use “${ctx.tgUser!.firstName.slice(0, 30)}”`, s, 'nu');
      await send(ctx, '👤 <b>Step 1 · Contact details</b>\n\nWhat name should we use for your order? Send it as a message.', navRow(kb, s, false));
      return;
    }
    case 'ENTERING_EMAIL': {
      const kb = new InlineKeyboard();
      flowButton(kb, '⏭ Skip', s, 'es');
      await send(ctx, '📧 Send your e-mail (optional) — or skip.', navRow(kb, s));
      return;
    }
    case 'ENTERING_PHONE': {
      const keyboard = new Keyboard().requestContact('📱 Share my phone number').row().text('Skip').resized().oneTime();
      await send(ctx, '📱 Send your phone number (optional), share it with the button below, or press <b>Skip</b>. /cancel stops the order.', keyboard);
      return;
    }
    case 'WAITING_FOR_MODEL': {
      const settings = await getSettings();
      const maxMb = Math.min(settings.orders.maxFileSizeMb, TELEGRAM_DOWNLOAD_LIMIT / 1024 / 1024);
      const kb = new InlineKeyboard();
      await send(
        ctx,
        [
          '📎 <b>Upload your 3D model</b>',
          '',
          `Send the model as a <b>file</b> (📎 → File). Formats: ${settings.orders.allowedExtensions.map((e) => e.toUpperCase()).join(', ')}. Up to ${maxMb} MB.`,
        ].join('\n'),
        navRow(kb, s, d.returnToReview === true),
      );
      return;
    }
    case 'SELECTING_MATERIAL': {
      const materials = await listPublicMaterials();
      if (materials.length === 0) {
        await send(ctx, 'No materials are available right now. Please try again later.', navRow(new InlineKeyboard(), s));
        return;
      }
      const kb = new InlineKeyboard();
      materials.forEach((m, i) => {
        flowButton(kb, `${d.material?.slug === m.slug ? '• ' : ''}${m.name}`, s, 'm', m.slug);
        if (i % 3 === 2) kb.row();
      });
      const lines = materials.map((m) => `<b>${escapeHtml(m.name)}</b>${m.description ? ` — ${escapeHtml(m.description.slice(0, 120))}` : ''}`);
      await send(ctx, ['🧵 <b>Select material</b>', '', ...lines].join('\n'), navRow(kb, s));
      return;
    }
    case 'SELECTING_COLOR': {
      const material = d.material ? await findMaterial(d.material.slug) : null;
      const colors = material ? parseColors(material.colors).filter((c) => c.available) : [];
      const kb = new InlineKeyboard();
      colors.forEach((c, i) => {
        flowButton(kb, `${d.color?.code === c.code ? '• ' : ''}${c.name}`, s, 'c', c.code);
        if (i % 3 === 2) kb.row();
      });
      await send(ctx, `🎨 <b>Select color</b> for ${escapeHtml(d.material?.name ?? '')}`, navRow(kb, s));
      return;
    }
    case 'CONFIGURING_PRINT': {
      const view = await configView(s);
      await send(ctx, view.text, view.kb);
      return;
    }
    case 'ENTERING_QUANTITY': {
      const max = (await getSettings()).orders.maxQuantityPerItem;
      await send(ctx, `🔢 Send the number of copies (1–${max}).`, navRow(new InlineKeyboard(), s));
      return;
    }
    case 'ENTERING_COMMENT': {
      const kb = new InlineKeyboard();
      if (d.comment) flowButton(kb, '🗑 Remove comment', s, 'cr');
      await send(ctx, `📝 Send a comment for the order (up to ${MAX_COMMENT} characters): deadlines, purpose, special wishes.`, navRow(kb, s));
      return;
    }
    case 'REVIEWING_ORDER': {
      const kb = new InlineKeyboard();
      flowButton(kb, '✅ Submit Order', s, 'sub').row();
      flowButton(kb, '✏️ Edit Order', s, 'ed');
      flowButton(kb, '📝 Comment', s, 'cm').row();
      flowButton(kb, '❌ Cancel', s, 'cx');
      await send(ctx, formatDraftSummary(d, contactOf(ctx)), kb);
      return;
    }
    default:
      await showWelcome(ctx);
  }
}

/** Applies a step change and renders it. Returns null when a concurrent update won. */
async function go(ctx: Ctx, s: Session, state: TelegramFlowState, data: DraftData, options: { silent?: boolean } = {}) {
  const next = await transition(tgId(ctx), s.revision, state, data);
  if (!next) {
    await send(ctx, '⌛ This step was already handled. Use the latest message, or /start.');
    return null;
  }
  if (!options.silent) await render(ctx, next);
  return next;
}

/** After an edit from the review screen, return straight to the review. */
function afterEdit(d: DraftData, nextState: TelegramFlowState): TelegramFlowState {
  return d.returnToReview ? 'REVIEWING_ORDER' : nextState;
}

async function loadFor(ctx: Ctx): Promise<Session> {
  const s = await loadSession(tgId(ctx));
  if (s.expired) await send(ctx, '⌛ Your unfinished order expired and was discarded.');
  return s;
}

// ───────────── Public entry points (used by bot commands) ─────────────

export async function showWelcome(ctx: Ctx, s?: Session): Promise<void> {
  const settings = await getSettings();
  const kb = mainMenuKeyboard();
  const session = s ?? (ctx.from ? await loadSession(tgId(ctx)) : undefined);
  if (session && hasActiveDraft(session)) {
    kb.row();
    flowButton(kb, '▶️ Continue my order', session, 'ct');
  }
  await send(ctx, welcomeText(settings.business.companyName), kb);
}

export async function cancelDraft(ctx: Ctx): Promise<void> {
  await resetSession(tgId(ctx));
  await send(ctx, '❌ Order creation cancelled.', { remove_keyboard: true });
  await showWelcome(ctx);
}

export async function showMyOrders(ctx: Ctx): Promise<void> {
  const { items, total } = await listOwnOrders(tgId(ctx), 1, 10);
  const tz = (await getSettings()).business.timezone;
  const kb = new InlineKeyboard();
  items.forEach((o, i) => {
    kb.text(`#${o.orderNumber}`, `m:view:${o.orderNumber}`);
    if (i % 4 === 3) kb.row();
  });
  kb.row().text('🖨 New order', 'm:order').text('🏠 Menu', 'm:menu');
  await send(ctx, formatOrderList(items, total, tz), kb);
}

export async function showOwnOrder(ctx: Ctx, orderNumber: number): Promise<void> {
  const tz = (await getSettings()).business.timezone;
  const order = await getOwnOrder(tgId(ctx), orderNumber);
  const kb = new InlineKeyboard().text('🔄 Refresh', `m:track:${order.orderNumber}`).text('📦 My Orders', 'm:orders');
  if (miniAppUrl) kb.row().webApp('📱 Open in app', `${miniAppUrl}/#/orders/${order.orderNumber}`);
  await send(ctx, formatClientOrder(order, tz), kb);
}

async function startOrder(ctx: Ctx, s: Session): Promise<void> {
  const settings = await getSettings();
  if (!settings.orders.acceptingOrders) {
    await send(ctx, '⏸ We are not accepting new orders at the moment. Please try again later.');
    return;
  }
  const data = newDraft();
  await go(ctx, s, ctx.tgUser!.profileConfirmedAt ? 'WAITING_FOR_MODEL' : 'ENTERING_NAME', data);
}

async function showWallet(ctx: Ctx): Promise<void> {
  const wallet = await getWalletForClient(ctx.tgUser!.clientId);
  const kb = new InlineKeyboard();
  if (miniAppUrl) kb.webApp(wallet ? '🔁 Change Wallet' : '🪙 Connect Wallet', `${miniAppUrl}/#/wallet`).row();
  if (wallet) kb.text('🔌 Disconnect', 'm:wdc').row();
  kb.text('🏠 Menu', 'm:menu');
  const note = miniAppUrl ? '' : '\n\nWallet linking is not available yet.';
  await send(ctx, formatWallet(wallet) + note, kb);
}

function clientActor(ctx: Ctx): Actor {
  return { type: 'CLIENT', label: `telegram-client:${ctx.from!.id}` };
}

// ───────────── Flow actions ─────────────

async function submitDraft(ctx: Ctx, s: Session): Promise<void> {
  const d = s.data;
  if (!d.file || !d.material || !d.color || !d.draftId) {
    await send(ctx, 'Some details are missing. Let’s go through the steps again.');
    await go(ctx, s, !d.file ? 'WAITING_FOR_MODEL' : 'SELECTING_MATERIAL', d);
    return;
  }
  // Locks the draft first: a second press (or a replayed callback) cannot submit again.
  const locked = await transition(tgId(ctx), s.revision, 'REVIEWING_ORDER', d);
  if (!locked) {
    await send(ctx, '⌛ This order is already being submitted.');
    return;
  }
  try {
    const result = await createTelegramOrder({
      telegramUserId: tgId(ctx),
      items: [{
        materialId: d.material.slug,
        color: d.color.code,
        quantity: d.quantity ?? 1,
        printQuality: d.printQuality ?? 'STANDARD',
        infillPercentage: d.infillPercentage ?? 20,
        postProcessing: d.postProcessing ?? [],
      }],
      files: [{ uploadId: d.file.uploadId, telegramUserId: tgId(ctx) }],
      comment: d.comment,
      idempotencyKey: d.draftId,
    });
    const orderNumber = Number(result.body.orderNumber);
    await transition(tgId(ctx), locked.revision, 'ORDER_COMPLETED', { orderNumber });
    await send(
      ctx,
      [
        '✅ <b>ORDER SUBMITTED</b>',
        '',
        `Order: <b>#${orderNumber}</b>`,
        'Status: Order created',
        '',
        'Our team will review your model and contact you here. You will get a message whenever the status changes.',
        '',
        `Thank you for choosing ${escapeHtml((await getSettings()).business.companyName)}!`,
      ].join('\n'),
      trackKeyboard(orderNumber).row().text('🏠 Menu', 'm:menu'),
    );
  } catch (err) {
    // The draft stays intact (now at the next revision) so the client can fix it and retry.
    const fresh = await loadSession(tgId(ctx));
    if (err instanceof AppError) {
      const code = err.code;
      const nextState: TelegramFlowState | null = code === 'UPLOAD_NOT_FOUND' || code === 'UPLOAD_ALREADY_ATTACHED' || code === 'UPLOAD_NOT_CONFIRMED'
        ? 'WAITING_FOR_MODEL'
        : code === 'MATERIAL_NOT_FOUND' || code === 'MATERIAL_UNAVAILABLE' ? 'SELECTING_MATERIAL'
          : code === 'COLOR_NOT_AVAILABLE' ? 'SELECTING_COLOR'
            : code === 'QUANTITY_TOO_LARGE' ? 'CONFIGURING_PRINT' : null;
      const hint = nextState === 'WAITING_FOR_MODEL' ? ' Please upload the model again.' : '';
      await send(ctx, `⚠️ ${escapeHtml(err.message)}.${hint}`);
      if (nextState) {
        const data = nextState === 'WAITING_FOR_MODEL' ? { ...fresh.data, file: undefined, returnToReview: true } : { ...fresh.data, returnToReview: true };
        await go(ctx, fresh, nextState, data);
      } else {
        await render(ctx, fresh);
      }
      return;
    }
    throw err;
  }
}

async function handleFlow(ctx: Ctx, s: Session, action: string, arg: string | undefined): Promise<void> {
  const d = s.data;
  const settings = await getSettings();

  switch (action) {
    case 'ct': // continue the draft
      return render(ctx, s);
    case 'rs': // start over
      return startOrder(ctx, s);
    case 'cx': {
      const next = await transition(tgId(ctx), s.revision, 'IDLE', {});
      if (!next) return;
      await send(ctx, '❌ Order creation cancelled.', { remove_keyboard: true });
      return showWelcome(ctx, next);
    }
    case 'bk': {
      const prev = d.returnToReview && s.state !== 'REVIEWING_ORDER' ? 'REVIEWING_ORDER' : BACK[s.state];
      if (!prev) {
        const next = await transition(tgId(ctx), s.revision, 'IDLE', {});
        if (next) await showWelcome(ctx, next);
        return;
      }
      await go(ctx, s, prev, { ...d, returnToReview: prev === 'REVIEWING_ORDER' ? false : d.returnToReview });
      return;
    }
    case 'nu': // use Telegram name
      if (s.state !== 'ENTERING_NAME') return render(ctx, s);
      await go(ctx, s, 'ENTERING_EMAIL', { ...d, profileName: [ctx.tgUser!.firstName, ctx.tgUser!.lastName].filter(Boolean).join(' ').slice(0, 120) });
      return;
    case 'es': // skip e-mail
      if (s.state !== 'ENTERING_EMAIL') return render(ctx, s);
      await go(ctx, s, 'ENTERING_PHONE', { ...d, profileEmail: null });
      return;
    case 'm': {
      if (s.state !== 'SELECTING_MATERIAL' || !arg) return render(ctx, s);
      const material = await findMaterial(arg);
      if (!material || material.archivedAt || !material.available) {
        await send(ctx, 'This material is no longer available. Please choose another one.');
        return render(ctx, s);
      }
      const sameMaterial = d.material?.slug === material.slug;
      await go(ctx, s, 'SELECTING_COLOR', { ...d, material: { slug: material.slug, name: material.name }, color: sameMaterial ? d.color : undefined });
      return;
    }
    case 'c': {
      if (s.state !== 'SELECTING_COLOR' || !arg || !d.material) return render(ctx, s);
      const material = await findMaterial(d.material.slug);
      const color = material ? parseColors(material.colors).find((c) => c.available && c.code === arg) : undefined;
      if (!color) {
        await send(ctx, 'This color is not available. Please choose another one.');
        return render(ctx, s);
      }
      await go(ctx, s, afterEdit(d, 'CONFIGURING_PRINT'), { ...d, color: { code: color.code, name: color.name } });
      return;
    }
    case 'q': case 'ql': case 'in': case 'pp': {
      if (s.state !== 'CONFIGURING_PRINT') return render(ctx, s);
      const next: DraftData = { ...d };
      if (action === 'q') {
        const q = Number(arg);
        if (!QUANTITY_PRESETS.includes(q) || q > settings.orders.maxQuantityPerItem) return;
        next.quantity = q;
      } else if (action === 'ql') {
        if (!(PRINT_QUALITIES as readonly string[]).includes(arg ?? '')) return;
        next.printQuality = arg as DraftData['printQuality'];
      } else if (action === 'in') {
        const v = Number(arg);
        if (!INFILL_PRESETS.includes(v)) return;
        next.infillPercentage = v;
      } else {
        if (!arg || !(arg in POST_PROCESSING_OPTIONS)) return;
        const set = new Set(d.postProcessing ?? []);
        if (set.has(arg)) set.delete(arg);
        else set.add(arg);
        next.postProcessing = [...set];
      }
      const updated = await go(ctx, s, 'CONFIGURING_PRINT', next, { silent: true });
      if (!updated) return;
      const view = await configView(updated);
      // Update the configuration message in place; fall back to a new message.
      await ctx.editMessageText(view.text, { ...html, reply_markup: view.kb }).catch(() => send(ctx, view.text, view.kb));
      return;
    }
    case 'qc':
      if (s.state !== 'CONFIGURING_PRINT') return render(ctx, s);
      await go(ctx, s, 'ENTERING_QUANTITY', d);
      return;
    case 'cd':
      if (s.state !== 'CONFIGURING_PRINT') return render(ctx, s);
      await go(ctx, s, 'REVIEWING_ORDER', { ...d, returnToReview: false });
      return;
    case 'cm':
      if (s.state !== 'REVIEWING_ORDER') return render(ctx, s);
      await go(ctx, s, 'ENTERING_COMMENT', d);
      return;
    case 'cr':
      if (s.state !== 'ENTERING_COMMENT') return render(ctx, s);
      await go(ctx, s, 'REVIEWING_ORDER', { ...d, comment: undefined });
      return;
    case 'ed': {
      if (s.state !== 'REVIEWING_ORDER') return render(ctx, s);
      const kb = new InlineKeyboard();
      flowButton(kb, '📎 Model', s, 'e', 'model');
      flowButton(kb, '🧵 Material & color', s, 'e', 'material').row();
      flowButton(kb, '⚙️ Configuration', s, 'e', 'config');
      flowButton(kb, '👤 Contact details', s, 'e', 'contact').row();
      flowButton(kb, '⬅️ Back to summary', s, 'ct');
      await send(ctx, '✏️ What would you like to change?', kb);
      return;
    }
    case 'e': {
      if (s.state !== 'REVIEWING_ORDER') return render(ctx, s);
      const target: Record<string, TelegramFlowState> = {
        model: 'WAITING_FOR_MODEL', material: 'SELECTING_MATERIAL', config: 'CONFIGURING_PRINT', contact: 'ENTERING_NAME',
      };
      const state = target[arg ?? ''];
      if (!state) return render(ctx, s);
      // After the change the dialogue returns to the summary (a new material also asks for its color).
      await go(ctx, s, state, { ...d, returnToReview: true });
      return;
    }
    case 'sub':
      if (s.state !== 'REVIEWING_ORDER') return render(ctx, s);
      return submitDraft(ctx, s);
    default:
      return render(ctx, s);
  }
}

async function finishProfile(ctx: Ctx, s: Session, phone: string | null): Promise<void> {
  const d = s.data;
  ctx.tgUser = await updateTelegramProfile(tgId(ctx), {
    name: d.profileName ?? ctx.tgUser!.client.name,
    email: d.profileEmail ?? null,
    phone,
    confirm: true,
  });
  await send(ctx, '✅ Contact details saved.', { remove_keyboard: true });
  const { profileName: _n, profileEmail: _e, ...rest } = d;
  await go(ctx, s, afterEdit(d, 'WAITING_FOR_MODEL'), rest);
}

// ───────────── Composer ─────────────

export function createCommerceComposer(options: CommerceOptions): Composer<Ctx> {
  const composer = new Composer<Ctx>();
  const pm = composer.chatType('private');

  // Every private-chat user gets (or refreshes) their client profile.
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
      case 'order': {
        const s = await loadFor(ctx);
        if (hasActiveDraft(s)) {
          const kb = new InlineKeyboard();
          flowButton(kb, '▶️ Continue', s, 'ct');
          flowButton(kb, '🔄 Start over', s, 'rs');
          return send(ctx, 'You have an unfinished order. Continue it or start over?', kb);
        }
        return startOrder(ctx, s);
      }
      case 'orders':
        return showMyOrders(ctx);
      case 'view':
      case 'track':
        if (!arg) return showMyOrders(ctx);
        return showOwnOrder(ctx, Number(arg));
      case 'wallet':
        return showWallet(ctx);
      case 'wdc':
        return send(
          ctx,
          'Disconnect your wallet from this account?',
          new InlineKeyboard().text('🔌 Yes, disconnect', 'm:wdcc').text('↩️ Keep', 'm:wallet'),
        );
      case 'wdcc': {
        const removed = await unlinkWallet(ctx.tgUser!.clientId, clientActor(ctx));
        await send(ctx, removed ? '🔌 Wallet disconnected.' : 'No wallet is linked.');
        return showWallet(ctx);
      }
      case 'about': {
        const b = (await getSettings()).business;
        const text = [
          `ℹ️ <b>${escapeHtml(b.companyName)}</b>`,
          '',
          escapeHtml(b.about ?? 'We print your 3D models in PLA, PETG, ABS and more — from prototypes to finished parts.'),
          '',
          `🌐 ${escapeHtml(env.FRONTEND_URL)}`,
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

  // ── Ordering flow (revision-checked) ──
  pm.callbackQuery(/^f:(\d{1,10}):([a-z]{1,3})(?::([A-Za-z0-9_-]{1,40}))?$/, async (ctx) => {
    const [, rev, action, arg] = ctx.match as RegExpMatchArray;
    const s = await loadFor(ctx);
    if (Number(rev) !== s.revision) {
      await ctx.answerCallbackQuery({ text: '⌛ This button is no longer active. Use the latest message.' }).catch(() => undefined);
      return;
    }
    await ctx.answerCallbackQuery().catch(() => undefined);
    await handleFlow(ctx, s, action!, arg);
  });

  // ── 3D model file ──
  pm.on('message:document', async (ctx) => {
    const s = await loadFor(ctx);
    if (s.state !== 'WAITING_FOR_MODEL') {
      if (!hasActiveDraft(s)) return send(ctx, 'To place an order, press 🖨 <b>Order 3D Print</b>.', mainMenuKeyboard());
      return send(ctx, 'I’m not expecting a file at this step. Use the buttons above, or press ⬅️ Back.');
    }
    const doc = ctx.message.document;
    const name = doc.file_name ?? 'model';
    try {
      // Cheap checks before downloading anything.
      await validateUploadMeta(name, doc.file_size ?? 1, TELEGRAM_DOWNLOAD_LIMIT);
      await ctx.replyWithChatAction('upload_document').catch(() => undefined);
      const content = await options.downloadFile(doc.file_id);
      const stored = await storeVerifiedFile({ fileName: name, content, telegramUserId: tgId(ctx), maxBytes: TELEGRAM_DOWNLOAD_LIMIT });
      await send(ctx, `✅ Model received: <b>${escapeHtml(stored.originalName)}</b>`);
      await go(ctx, s, afterEdit(s.data, 'SELECTING_MATERIAL'), {
        ...s.data,
        file: { uploadId: stored.id, name: stored.originalName, size: stored.fileSize },
      });
    } catch (err) {
      if (err instanceof AppError && err.status < 500) {
        const limitHint = err.code === 'FILE_TOO_LARGE'
          ? `\nFiles over ${TELEGRAM_DOWNLOAD_LIMIT / 1024 / 1024} MB can be sent through our website: ${escapeHtml(env.FRONTEND_URL)}`
          : '';
        return send(ctx, `⚠️ ${escapeHtml(err.message)}.${limitHint}\n\nPlease send a supported 3D model file (STL, 3MF, OBJ, STEP, STP).`);
      }
      throw err;
    }
  });

  pm.on(['message:photo', 'message:video', 'message:audio', 'message:voice', 'message:sticker'], async (ctx) => {
    const s = await loadFor(ctx);
    if (s.state === 'WAITING_FOR_MODEL') return send(ctx, 'Please send the 3D model as a <b>file</b> (📎 → File), not as media.');
    return send(ctx, 'Please use the buttons. /start opens the menu.');
  });

  // ── Shared phone number ──
  pm.on('message:contact', async (ctx) => {
    const s = await loadFor(ctx);
    if (s.state !== 'ENTERING_PHONE') return;
    const contact = ctx.message.contact;
    if (contact.user_id !== ctx.from.id) return send(ctx, 'Please share your own phone number, or press Skip.');
    const phone = PhoneInput.safeParse(`+${contact.phone_number.replace(/\D/g, '')}`);
    if (!phone.success) return send(ctx, 'This phone number looks invalid. Send it as text, or press Skip.');
    await finishProfile(ctx, s, phone.data);
  });

  // ── Text input for the current step ──
  pm.on('message:text', async (ctx, next) => {
    if (ctx.message.text.startsWith('/')) return next();
    const s = await loadFor(ctx);
    const text = ctx.message.text;
    const d = s.data;

    switch (s.state) {
      case 'ENTERING_NAME': {
        const name = cleanText(120).refine((v) => v.length > 0).safeParse(text);
        if (!name.success) return send(ctx, 'Please send a name (up to 120 characters).');
        await go(ctx, s, 'ENTERING_EMAIL', { ...d, profileName: name.data });
        return;
      }
      case 'ENTERING_EMAIL': {
        const email = EmailInput.safeParse(text);
        if (!email.success) return send(ctx, 'This doesn’t look like an e-mail address. Send a valid e-mail or press Skip.');
        const taken = await prisma.client.findFirst({ where: { email: email.data, NOT: { id: ctx.tgUser!.clientId } }, select: { id: true } });
        if (taken) return send(ctx, 'This e-mail is already used by another customer profile. Send another e-mail or press Skip — we can reach you in Telegram.');
        await go(ctx, s, 'ENTERING_PHONE', { ...d, profileEmail: email.data });
        return;
      }
      case 'ENTERING_PHONE': {
        if (/^skip$/i.test(text.trim())) return finishProfile(ctx, s, null);
        const phone = PhoneInput.safeParse(text);
        if (!phone.success) return send(ctx, 'Please send a valid phone number (e.g. +373 60 000 000), or press Skip.');
        return finishProfile(ctx, s, phone.data);
      }
      case 'ENTERING_QUANTITY': {
        const max = (await getSettings()).orders.maxQuantityPerItem;
        const q = Number(text.trim());
        if (!Number.isInteger(q) || q < 1 || q > max) return send(ctx, `Please send a whole number from 1 to ${max}.`);
        await go(ctx, s, 'CONFIGURING_PRINT', { ...d, quantity: q });
        return;
      }
      case 'ENTERING_COMMENT': {
        const comment = cleanText(MAX_COMMENT).safeParse(text);
        if (!comment.success || !comment.data) return send(ctx, `Please send a comment of up to ${MAX_COMMENT} characters.`);
        await go(ctx, s, 'REVIEWING_ORDER', { ...d, comment: comment.data });
        return;
      }
      case 'WAITING_FOR_MODEL':
        return send(ctx, 'Please send your 3D model as a file (📎 → File).');
      case 'IDLE':
      case 'ORDER_COMPLETED':
        // Not in a dialogue: admins get the admin fallback, clients the menu.
        if (ctx.actor) return next();
        return showWelcome(ctx, s);
      default:
        return send(ctx, 'Please use the buttons above. /cancel stops the order.');
    }
  });

  return composer;
}

export function logDownloadFailure(err: unknown, fileId: string): void {
  logger.warn({ err: { message: (err as Error).message }, fileIdTail: fileId.slice(-6) }, 'Telegram file download failed');
}
