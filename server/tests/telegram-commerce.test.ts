import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/database/prisma.js';
import { deliverNotification, type TelegramSender } from '../src/modules/notifications/notifications.service.js';
import { ADMIN_ID, setupBot } from './bot-harness.js';
import { binaryStl, createOrder, getApp, resetDatabase, tokens } from './helpers.js';

const CLIENT_ID = 555001;
const OTHER_CLIENT_ID = 555002;

beforeEach(resetDatabase);

const files = {
  good: binaryStl(2),
  fake: Buffer.from('this is not an stl file at all, just text pretending to be one'),
};

/** Walks a new client through the whole dialogue up to the order summary. */
async function walkToReview(b: ReturnType<typeof setupBot>, userId = CLIENT_ID) {
  await b.text('/start', userId);
  await b.press('m:order', userId);
  expect(b.lastReply()).toContain('Contact details');
  await b.press(b.button('Use'), userId); // Telegram first name
  expect(b.lastReply()).toContain('e-mail');
  await b.text('alex.tg@example.com', userId);
  expect(b.lastReply()).toContain('phone');
  await b.contact(userId, '37360111222');
  expect(b.replies().join('\n')).toContain('Contact details saved');
  expect(b.lastReply()).toContain('Upload your 3D model');
  await b.document(userId, 'good', 'robot_arm.stl');
  expect(b.replies().join('\n')).toContain('Model received: <b>robot_arm.stl</b>');
  expect(b.lastReply()).toContain('Select material');
  await b.press(b.button('PETG'), userId);
  expect(b.lastReply()).toContain('Select color');
  await b.press(b.button('White'), userId);
  expect(b.lastReply()).toContain('Print configuration');
  await b.press(b.button('2 pcs'), userId);
  await b.press(b.button('High'), userId);
  await b.press(b.button('40%'), userId);
  await b.press(b.button('Sanding'), userId);
  expect(b.lastReply()).toContain('Quantity: <b>2</b>');
  expect(b.lastReply()).toContain('Quality: <b>High</b> (0.16 mm)');
  expect(b.lastReply()).toContain('Infill: <b>40%</b>');
  expect(b.lastReply()).toContain('Post-processing: Sanding');
  await b.press(b.button('Continue'), userId);
  expect(b.lastReply()).toContain('ORDER SUMMARY');
}

describe('Telegram client menu', () => {
  it('/start shows the welcome message and the client menu', async () => {
    await prisma.setting.create({ data: { key: 'business', value: { companyName: 'Print Lab' } } });
    const b = setupBot();
    await b.text('/start', CLIENT_ID);
    expect(b.lastReply()).toContain('Welcome to <b>Print Lab</b>');
    expect(b.lastReply()).toContain('Turn your ideas into physical objects.');
    expect(b.lastButtons().map((x) => x.callback_data)).toEqual(['m:order', 'm:orders', 'm:wallet', 'm:about', 'm:support']);
    // The Telegram account got exactly one client profile.
    const user = await prisma.telegramUser.findUniqueOrThrow({ where: { telegramUserId: BigInt(CLIENT_ID) }, include: { client: true } });
    expect(user.client).toMatchObject({ name: 'Alex', email: null, telegramUsername: `u${CLIENT_ID}` });
    await b.text('/start', CLIENT_ID);
    expect(await prisma.client.count()).toBe(1);
  });

  it('about, support and help', async () => {
    await prisma.setting.create({ data: { key: 'business', value: { supportTelegram: 'print_support', contactEmail: 'help@print.example' } } });
    const b = setupBot();
    await b.press('m:support', CLIENT_ID);
    expect(b.lastReply()).toContain('@print_support');
    expect(b.lastReply()).toContain('help@print.example');
    expect(b.lastButtons()[0]).toMatchObject({ url: 'https://t.me/print_support' });
    await b.press('m:about', CLIENT_ID);
    expect(b.lastReply()).toContain('http://localhost:5173');
    await b.text('/help', CLIENT_ID);
    expect(b.lastReply()).toContain('How to order');
  });
});

describe('Telegram ordering flow', () => {
  it('creates an order in the shared orders table with source TELEGRAM_WEB3 and notifies admins', async () => {
    const b = setupBot({ files });
    await walkToReview(b);
    const summary = b.lastReply();
    expect(summary).toContain('Model: robot_arm.stl');
    expect(summary).toContain('Material: PETG');
    expect(summary).toContain('Color: White');
    expect(summary).toContain('Contact: Alex · alex.tg@example.com · +37360111222');
    expect(summary).not.toMatch(/price|€/i);

    await b.press(b.button('Comment'), CLIENT_ID);
    await b.text('Please make it <b>sturdy</b>', CLIENT_ID);
    expect(b.lastReply()).toContain('Comment: Please make it &lt;b&gt;sturdy&lt;/b&gt;');
    await b.press(b.button('Submit Order'), CLIENT_ID);
    expect(b.lastReply()).toContain('ORDER SUBMITTED');
    expect(b.lastReply()).toContain('#1001');
    expect(b.lastButtons()[0]).toMatchObject({ callback_data: 'm:track:1001' });

    const order = await prisma.order.findUniqueOrThrow({
      where: { orderNumber: 1001 },
      include: { client: true, items: true, files: true, statusHistory: true, notifications: true },
    });
    expect(order).toMatchObject({ source: 'TELEGRAM_WEB3', telegramUserId: BigInt(CLIENT_ID), status: 'NEW', customerComment: 'Please make it <b>sturdy</b>' });
    expect(order.client).toMatchObject({ name: 'Alex', email: 'alex.tg@example.com', phone: '+37360111222' });
    expect(order.items[0]).toMatchObject({
      materialNameSnapshot: 'PETG', color: 'white', quantity: 2, printQuality: 'HIGH', infillPercentage: 40,
      additionalOptions: { postProcessing: ['sanding'] },
    });
    expect(order.files).toHaveLength(1);
    expect(order.files[0]).toMatchObject({ originalName: 'robot_arm.stl', mimeType: 'model/stl', status: 'UPLOADED', telegramUserId: BigInt(CLIENT_ID) });
    expect(order.statusHistory[0]).toMatchObject({ newStatus: 'NEW', actorType: 'CLIENT', actorLabel: `telegram-client:${CLIENT_ID}` });
    expect(order.notifications.map((n) => n.type)).toEqual(['ORDER_CREATED']);

    // The admin notification identifies the Telegram source.
    const sent: { chatId: string; text: string }[] = [];
    const sender: TelegramSender = { async sendMessage(chatId, text) { sent.push({ chatId: String(chatId), text }); return { message_id: 1 }; } };
    await deliverNotification(order.notifications[0]!.id, sender);
    expect(sent.map((s) => s.chatId).sort()).toEqual(['111111', '222222']);
    expect(sent[0]!.text).toContain('💎 <b>NEW WEB3 ORDER #1001</b>');
    expect(sent[0]!.text).toContain(`Telegram: @u${CLIENT_ID} (ID <code>${CLIENT_ID}</code>)`);
    expect(sent[0]!.text).toContain('Wallet: not linked');

    // Admins see it in the same dashboard list.
    const t = await tokens();
    const list = await request(getApp()).get('/api/v1/admin/orders?source=TELEGRAM_WEB3').set({ Authorization: `Bearer ${t.manager}` });
    expect(list.body.data.map((o: { orderNumber: number }) => o.orderNumber)).toEqual([1001]);
    const detail = await request(getApp()).get(`/api/v1/admin/orders/${order.id}`).set({ Authorization: `Bearer ${t.manager}` });
    expect(detail.body.data).toMatchObject({ source: 'TELEGRAM_WEB3', telegramUserId: String(CLIENT_ID) });
  });

  it('rejects stale or replayed buttons and never submits twice', async () => {
    const b = setupBot({ files });
    await walkToReview(b);
    const submit = b.button('Submit Order');
    const oldMaterialButton = 'f:1:m:pla';
    await b.press(submit, CLIENT_ID);
    await b.press(submit, CLIENT_ID); // double tap / replay
    expect(b.lastCallbackAnswer()).toContain('no longer active');
    await b.press(oldMaterialButton, CLIENT_ID);
    expect(b.lastCallbackAnswer()).toContain('no longer active');
    expect(await prisma.order.count()).toBe(1);
    expect(await prisma.idempotencyKey.count()).toBe(1);
  });

  it('validates input at every step and explains problems', async () => {
    const b = setupBot({ files });
    await b.press('m:order', CLIENT_ID);
    await b.text('   ', CLIENT_ID);
    expect(b.lastReply()).toContain('Please send a name');
    await b.text('Alex Popescu', CLIENT_ID);
    const skipEmail = b.button('Skip');
    await b.text('not-an-email', CLIENT_ID);
    expect(b.lastReply()).toContain('doesn’t look like an e-mail');
    // An e-mail of another customer cannot be taken over.
    await createOrder();
    await b.text('alex@example.com', CLIENT_ID);
    expect(b.lastReply()).toContain('already used by another customer profile');
    await b.press(skipEmail, CLIENT_ID);
    await b.contact(CLIENT_ID, '37360999999', 777); // someone else's contact card
    expect(b.lastReply()).toContain('share your own phone number');
    await b.text('Skip', CLIENT_ID);
    expect(b.lastReply()).toContain('Upload your 3D model');

    await b.text('here is my model', CLIENT_ID);
    expect(b.lastReply()).toContain('as a file');
    await b.document(CLIENT_ID, 'good', 'archive.zip');
    expect(b.lastReply()).toContain('Unsupported file type &quot;.zip&quot;');
    await b.document(CLIENT_ID, 'fake', 'fake.stl');
    expect(b.lastReply()).toContain('not a valid .stl model');
    await b.document(CLIENT_ID, 'good', 'huge.stl', 25 * 1024 * 1024);
    expect(b.lastReply()).toContain('limit');
    expect(b.lastReply()).toContain('http://localhost:5173');
    expect(await prisma.uploadedFile.count()).toBe(1); // only the website order's file; rejected files were never stored

    await b.document(CLIENT_ID, 'good', 'ok.stl');
    expect(b.lastReply()).toContain('Select material');
    await b.press('f:999:m:nylon', CLIENT_ID); // forged revision
    expect(b.lastCallbackAnswer()).toContain('no longer active');
    const rev = b.button('PLA').split(':')[1];
    await b.press(`f:${rev}:m:nylon`, CLIENT_ID); // unavailable material
    expect(b.lastReply()).toContain('Select material');
    await b.press(b.button('PLA'), CLIENT_ID);
    const crev = b.button('Black').split(':')[1];
    await b.press(`f:${crev}:c:retired`, CLIENT_ID); // unavailable color
    expect(b.replies().at(-2)).toContain('color is not available');
    await b.press(b.button('Black'), CLIENT_ID);
    await b.press(b.button('Other'), CLIENT_ID);
    await b.text('0', CLIENT_ID);
    expect(b.lastReply()).toContain('whole number from 1 to 100');
    await b.text('7', CLIENT_ID);
    expect(b.lastReply()).toContain('Quantity: <b>7</b>');
    const user = await prisma.telegramUser.findUniqueOrThrow({ where: { telegramUserId: BigInt(CLIENT_ID) }, include: { client: true } });
    expect(user.client).toMatchObject({ name: 'Alex Popescu', email: null, phone: null });
    expect(user.profileConfirmedAt).not.toBeNull();
  });

  it('supports back, edit, cancel, restart and session expiry', async () => {
    const b = setupBot({ files });
    await walkToReview(b);
    await b.press(b.button('Edit Order'), CLIENT_ID);
    await b.press(b.button('Material & color'), CLIENT_ID);
    await b.press(b.button('PLA'), CLIENT_ID);
    await b.press(b.button('Black'), CLIENT_ID);
    expect(b.lastReply()).toContain('ORDER SUMMARY'); // straight back to the summary
    expect(b.lastReply()).toContain('Material: PLA');
    expect(b.lastReply()).toContain('Quantity: 2'); // configuration kept

    await b.press(b.button('Edit Order'), CLIENT_ID);
    await b.press(b.button('Configuration'), CLIENT_ID);
    await b.press(b.button('Back'), CLIENT_ID);
    expect(b.lastReply()).toContain('ORDER SUMMARY');

    // /start offers to continue the draft.
    await b.text('/start', CLIENT_ID);
    await b.press(b.button('Continue my order'), CLIENT_ID);
    expect(b.lastReply()).toContain('ORDER SUMMARY');

    // Expired drafts are discarded.
    await prisma.telegramSession.update({ where: { telegramUserId: BigInt(CLIENT_ID) }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await b.press('m:order', CLIENT_ID);
    expect(b.replies().join('\n')).toContain('expired and was discarded');
    expect(b.lastReply()).toContain('Upload your 3D model'); // profile is saved, so the new draft starts with the model

    await b.text('/cancel', CLIENT_ID);
    expect(b.replies().join('\n')).toContain('Order creation cancelled');
    expect((await prisma.telegramSession.findUniqueOrThrow({ where: { telegramUserId: BigInt(CLIENT_ID) } })).state).toBe('IDLE');
    expect(await prisma.order.count()).toBe(0);
  });

  it('pauses ordering when the shop does not accept orders', async () => {
    await prisma.setting.create({ data: { key: 'orders', value: { acceptingOrders: false } } });
    const b = setupBot();
    await b.press('m:order', CLIENT_ID);
    expect(b.lastReply()).toContain('not accepting new orders');
  });
});

describe('My Orders and tracking', () => {
  it('shows only the user’s own orders with a timeline, and pushes status updates to the client', async () => {
    const b = setupBot({ files });
    await walkToReview(b);
    await b.press(b.button('Submit Order'), CLIENT_ID);
    await createOrder(); // a website order (#1002) that must never show up for the Telegram user

    await b.press('m:orders', CLIENT_ID);
    expect(b.lastReply()).toContain('#1001');
    expect(b.lastReply()).not.toContain('#1002');
    await b.text('/order 1002', CLIENT_ID);
    expect(b.lastReply()).toContain('Order not found');
    await b.text('/order 1001', OTHER_CLIENT_ID);
    expect(b.lastReply()).toContain('Order not found');

    // Admin accepts the order in Telegram → the client gets an update in their own chat.
    await b.press('o:a:1001', ADMIN_ID);
    const order = await prisma.order.findUniqueOrThrow({ where: { orderNumber: 1001 } });
    await prisma.order.update({ where: { id: order.id }, data: { adminComment: 'SECRET internal' } });
    const clientNote = await prisma.notification.findFirstOrThrow({ where: { orderId: order.id, type: 'CLIENT_ORDER_STATUS' } });
    expect(clientNote.recipientChatId).toBe(BigInt(CLIENT_ID));

    const sent: { chatId: string; text: string; markup: unknown }[] = [];
    const sender: TelegramSender = {
      async sendMessage(chatId, text, other) { sent.push({ chatId: String(chatId), text, markup: other?.reply_markup }); return { message_id: 1 }; },
    };
    expect(await deliverNotification(clientNote.id, sender)).toBe('sent');
    expect(sent.map((s) => s.chatId)).toEqual([String(CLIENT_ID)]); // client only, not admins
    expect(sent[0]!.text).toContain('Order #1001 update');
    expect(sent[0]!.text).toContain('Status: <b>Reviewing</b>');
    expect(sent[0]!.text).toContain('✓ Order created\n● Reviewing\n○ In production');
    expect(sent[0]!.text).not.toContain('SECRET');
    expect(sent[0]!.text).not.toContain('telegram:111111');
    expect(JSON.stringify(sent[0]!.markup)).toContain('m:track:1001');

    await b.press('m:track:1001', CLIENT_ID);
    expect(b.lastReply()).toContain('Production: <b>Reviewing</b>');
    expect(b.lastReply()).toContain('✓ Order created');
    expect(b.lastReply()).not.toContain('SECRET');

    // Website orders produce no client Telegram notification.
    const website = await prisma.order.findUniqueOrThrow({ where: { orderNumber: 1002 } });
    await b.press('o:a:1002', ADMIN_ID);
    expect(await prisma.notification.count({ where: { orderId: website.id, type: 'CLIENT_ORDER_STATUS' } })).toBe(0);
  });
});

describe('My Wallet in the bot', () => {
  it('offers the Mini App to connect a wallet and lets the user disconnect it', async () => {
    const b = setupBot();
    await b.press('m:wallet', CLIENT_ID);
    expect(b.lastReply()).toContain('No wallet linked');
    expect(b.lastReply()).toContain('never ask for your seed phrase');
    expect(b.lastButtons()[0]).toMatchObject({ text: '🪙 Connect Wallet', web_app: { url: 'https://miniapp.test.local/#/wallet' } });

    const user = await prisma.telegramUser.findUniqueOrThrow({ where: { telegramUserId: BigInt(CLIENT_ID) } });
    await prisma.wallet.create({ data: { clientId: user.clientId, address: '0x52908400098527886E0F7030069857D2E4169EE7', chainId: 8453, isVerified: true, verifiedAt: new Date() } });
    await b.press('m:wallet', CLIENT_ID);
    expect(b.lastReply()).toContain('0x52908400098527886E0F7030069857D2E4169EE7');
    expect(b.lastReply()).toContain('Network: Base');
    expect(b.lastButtons().map((x) => x.text)).toContain('🔁 Change Wallet');
    await b.press('m:wdc', CLIENT_ID);
    await b.press('m:wdcc', CLIENT_ID);
    expect(b.replies().join('\n')).toContain('Wallet disconnected');
    expect(await prisma.wallet.count()).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: 'wallet.unlink' } })).toBe(1);
  });
});
