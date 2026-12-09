import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/database/prisma.js';
import { ADMIN_ID, STRANGER_ID, setupBot as setup } from './bot-harness.js';
import { createOrder, resetDatabase } from './helpers.js';

beforeEach(resetDatabase);

describe('Telegram bot authorization', () => {
  it('refuses admin commands and buttons to users who are not in TELEGRAM_ADMIN_IDS and changes nothing', async () => {
    const { order } = await createOrder();
    const b = setup();
    await b.text('/stats', STRANGER_ID);
    expect(b.lastReply()).toContain('Access denied');
    await b.text('/new', STRANGER_ID);
    expect(b.lastReply()).toContain('Access denied');
    // /orders and /order show a client only their own orders.
    await b.text('/orders', STRANGER_ID);
    expect(b.lastReply()).toContain('You have no orders yet');
    await b.text(`/order ${order.orderNumber}`, STRANGER_ID);
    expect(b.lastReply()).toContain('Order not found');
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
    expect(b.lastButtons().map((x) => x.callback_data)).toEqual(['m:menu']);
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

  it('has no price buttons', async () => {
    const { order } = await createOrder();
    const b = setup();
    await b.press(`o:v:${order.orderNumber}`);
    const labels = b.lastButtons().map((x) => x.text).join(' ');
    expect(labels).toContain('Accept');
    expect(labels).toContain('Change Status');
    expect(labels).not.toMatch(/price/i);
    expect(b.lastReply()).not.toMatch(/price|€/i);
    await b.press(`o:p:${order.orderNumber}`);
    expect(b.lastReply()).toContain('Unknown action');
  });

  it('status menu only offers valid transitions; contact shows client details', async () => {
    const { order } = await createOrder({ client: { name: 'Alex', email: 'alex@example.com', telegramUsername: 'alex_print' } });
    const b = setup();
    await b.press(`o:s:${order.orderNumber}`);
    const menu = b.calls.filter((c) => c.method === 'sendMessage').at(-1)!.payload.reply_markup as { inline_keyboard: { callback_data: string }[][] };
    const data = menu.inline_keyboard.flat().map((k) => k.callback_data);
    expect(data).toEqual([`o:st:1001:REVIEWING`, `o:r:1001`]);

    await b.press(`o:c:${order.orderNumber}`);
    expect(b.lastReply()).toContain('alex@example.com');
    expect(b.lastReply()).toContain('@alex_print');

    await b.press(`o:st:${order.orderNumber}:SHIPPED`);
    expect(b.lastReply()).toContain('Cannot change status');
    await b.press(`o:st:${order.orderNumber}:HACKED`);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('NEW');
  });
});
