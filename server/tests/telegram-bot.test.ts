import { beforeEach, describe, expect, it } from 'vitest';
import type { Update } from 'grammy/types';
import { prisma } from '../src/database/prisma.js';
import { createBot } from '../src/modules/telegram/bot.js';
import { MemoryBotStateStore } from '../src/modules/telegram/state-store.js';
import { createOrder, resetDatabase } from './helpers.js';

const ADMIN_ID = 111111;
const STRANGER_ID = 999999;

type ApiCall = { method: string; payload: Record<string, unknown> };

function setup() {
  const calls: ApiCall[] = [];
  const bot = createBot('000000:test-token', {
    adminIds: [BigInt(ADMIN_ID)],
    state: new MemoryBotStateStore(),
    botInfo: {
      id: 1, is_bot: true, first_name: 'Test', username: 'test_bot', can_join_groups: false,
      can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false,
      has_main_web_app: false,
    } as never,
  });
  // Intercept every outgoing Telegram API call — nothing leaves the process.
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload: payload as Record<string, unknown> });
    const result = method === 'sendMessage'
      ? { message_id: calls.length, date: 0, chat: { id: (payload as { chat_id: number }).chat_id, type: 'private' }, text: '' }
      : true;
    return { ok: true, result } as never;
  });
  let updateId = 0;
  const from = (id: number) => ({ id, is_bot: false, first_name: 'U', username: `u${id}` });
  const chat = (id: number) => ({ id, type: 'private' as const, first_name: 'U' });
  const text = (t: string, userId = ADMIN_ID) => {
    const entities = t.startsWith('/') ? [{ type: 'bot_command' as const, offset: 0, length: t.split(' ')[0]!.length }] : undefined;
    return bot.handleUpdate({ update_id: ++updateId, message: { message_id: updateId, date: 0, chat: chat(userId), from: from(userId), text: t, entities } } as Update);
  };
  const press = (data: string, userId = ADMIN_ID) =>
    bot.handleUpdate({
      update_id: ++updateId,
      callback_query: { id: String(updateId), chat_instance: '1', from: from(userId), data, message: { message_id: 1, date: 0, chat: chat(userId), text: 'x' } },
    } as Update);
  const replies = () => calls.filter((c) => c.method === 'sendMessage').map((c) => String(c.payload.text));
  const lastReply = () => replies().at(-1) ?? '';
  return { bot, calls, text, press, replies, lastReply };
}

beforeEach(resetDatabase);

describe('Telegram bot authorization', () => {
  it('refuses users who are not in TELEGRAM_ADMIN_IDS and changes nothing', async () => {
    const { order } = await createOrder();
    const b = setup();
    await b.text('/orders', STRANGER_ID);
    expect(b.lastReply()).toContain('Access denied');
    await b.press(`o:a:${order.orderNumber}`, STRANGER_ID);
    expect(b.calls.find((c) => c.method === 'answerCallbackQuery')?.payload.text).toContain('Access denied');
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('NEW');
  });

  it('refuses an allow-listed Telegram user whose linked admin account is disabled', async () => {
    await prisma.admin.update({ where: { email: 'admin@test.local' }, data: { telegramUserId: BigInt(ADMIN_ID), isActive: false } });
    const b = setup();
    await b.text('/new');
    expect(b.lastReply()).toContain('Access denied');
  });
});

describe('Telegram bot commands', () => {
  it('/start, /help, /new, /orders, /order, /stats', async () => {
    await createOrder();
    await createOrder({ client: { name: 'Maria', email: 'maria@example.com' } });
    const b = setup();
    await b.text('/start');
    expect(b.lastReply()).toContain('/orders');
    await b.text('/new');
    expect(b.lastReply()).toContain('#1002');
    expect(b.lastReply()).toContain('#1001');
    await b.text('/orders');
    expect(b.lastReply()).toContain('Active orders');
    await b.text('/order 1002');
    expect(b.lastReply()).toContain('ORDER #1002');
    expect(b.lastReply()).toContain('Maria');
    await b.text('/order 5555');
    expect(b.lastReply()).toContain('not found');
    await b.text('/order abc');
    expect(b.lastReply()).toContain('Usage');
    await b.text('/stats');
    expect(b.lastReply()).toContain('Orders: 2');
  });
});

describe('Telegram bot order management', () => {
  it('accept → REVIEWING, recorded in history as a Telegram action', async () => {
    const { order } = await createOrder();
    const b = setup();
    await b.press(`o:a:${order.orderNumber}`);
    expect(b.lastReply()).toContain('Accepted');
    const row = await prisma.order.findUniqueOrThrow({ where: { id: order.id }, include: { statusHistory: { orderBy: { createdAt: 'asc' } } } });
    expect(row.status).toBe('REVIEWING');
    expect(row.statusHistory[1]).toMatchObject({ oldStatus: 'NEW', newStatus: 'REVIEWING', actorType: 'TELEGRAM', actorLabel: 'telegram:111111 @u111111' });
    // A second accept is rejected with a readable message (invalid transition).
    await b.press(`o:a:${order.orderNumber}`);
    expect(b.lastReply()).toMatch(/Cannot change status|already/);
  });

  it('reject asks for confirmation before cancelling', async () => {
    const { order } = await createOrder();
    const b = setup();
    await b.press(`o:r:${order.orderNumber}`);
    expect(b.lastReply()).toContain('Reject order #1001?');
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('NEW');
    await b.press(`o:rc:${order.orderNumber}`);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('CANCELLED');
  });

  it('set price: step-by-step with validation and confirmation', async () => {
    const { order } = await createOrder();
    const b = setup();
    await b.press(`o:p:${order.orderNumber}`);
    expect(b.lastReply()).toContain('Send the final price for order #1001');
    await b.text('forty five');
    expect(b.lastReply()).toContain('Invalid format');
    await b.text('-3');
    expect(b.lastReply()).toContain('Invalid format');
    await b.text('45,50');
    expect(b.lastReply()).toContain('45.50');
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).finalPrice).toBeNull(); // not yet

    await b.press(`o:pc:${order.orderNumber}:999999`); // tampered / stale confirmation
    expect(b.lastReply()).toContain('expired');
    await b.text('45,50');
    await b.press(`o:pc:${order.orderNumber}:4550`);
    expect(b.lastReply()).toContain('€45.50');
    const row = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(row.finalPrice?.toFixed(2)).toBe('45.50');
    expect(await prisma.auditLog.count({ where: { action: 'order.update', actorType: 'TELEGRAM' } })).toBe(1);

    // Offered follow-up: mark as QUOTED.
    await b.press(`o:st:${order.orderNumber}:QUOTED`);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('QUOTED');
  });

  it('status menu only offers valid transitions; contact shows client details', async () => {
    const { order } = await createOrder({ client: { name: 'Alex', email: 'alex@example.com', telegramUsername: 'alex_print' } });
    const b = setup();
    await b.press(`o:s:${order.orderNumber}`);
    const menu = b.calls.filter((c) => c.method === 'sendMessage').at(-1)!.payload.reply_markup as { inline_keyboard: { callback_data: string }[][] };
    const data = menu.inline_keyboard.flat().map((k) => k.callback_data);
    expect(data).toEqual([`o:st:1001:REVIEWING`, `o:st:1001:QUOTED`, `o:r:1001`]);

    await b.press(`o:c:${order.orderNumber}`);
    expect(b.lastReply()).toContain('alex@example.com');
    expect(b.lastReply()).toContain('@alex_print');

    await b.press(`o:st:${order.orderNumber}:SHIPPED`);
    expect(b.lastReply()).toContain('Cannot change status');
    await b.press(`o:st:${order.orderNumber}:HACKED`);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('NEW');
  });
});
