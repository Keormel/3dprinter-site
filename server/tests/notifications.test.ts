import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Worker } from 'bullmq';
import { prisma } from '../src/database/prisma.js';
import {
  deliverNotification, PermanentDeliveryError, RetryLaterError, sweepPendingNotifications, type TelegramSender,
} from '../src/modules/notifications/notifications.service.js';
import { notificationQueue } from '../src/modules/notifications/queue.js';
import { startNotificationWorker } from '../src/workers/notification.worker.js';
import { createOrder, getApp, resetDatabase, tokens } from './helpers.js';

type Call = { chatId: string; text: string };

function mockSender(behaviour: (chatId: string, attempt: number) => Error | 'ok' = () => 'ok') {
  const calls: Call[] = [];
  const delivered: Call[] = [];
  const attempts = new Map<string, number>();
  const sender: TelegramSender = {
    async sendMessage(chatId, text) {
      const id = String(chatId);
      const n = (attempts.get(id) ?? 0) + 1;
      attempts.set(id, n);
      calls.push({ chatId: id, text });
      const r = behaviour(id, n);
      if (r !== 'ok') throw r;
      delivered.push({ chatId: id, text });
      return { message_id: 1000 + calls.length };
    },
  };
  return { sender, calls, delivered };
}

const tgError = (code: number, description: string, retryAfter?: number) =>
  Object.assign(new Error(description), { error_code: code, description, parameters: retryAfter ? { retry_after: retryAfter } : undefined });

let worker: Worker | undefined;
beforeEach(async () => {
  await resetDatabase();
  await notificationQueue().obliterate({ force: true });
  await notificationQueue().resume(); // obliterate() pauses the queue
});
afterEach(async () => {
  await worker?.close();
  worker = undefined;
});

async function newNotification() {
  const { order } = await createOrder();
  return prisma.notification.findFirstOrThrow({ where: { orderId: order.id } });
}

describe('deliverNotification', () => {
  it('sends the order message with inline keyboard to every admin chat and marks SENT', async () => {
    const n = await newNotification();
    const { sender, delivered } = mockSender();
    expect(await deliverNotification(n.id, sender)).toBe('sent');
    expect(delivered.map((d) => d.chatId).sort()).toEqual(['111111', '222222']);
    expect(delivered[0]!.text).toContain('NEW WEBSITE ORDER #1001');
    expect(delivered[0]!.text).not.toMatch(/price|€/i);
    expect(delivered[0]!.text).toContain('Email: alex@example.com');
    expect(delivered[0]!.text).toContain('model_3d.stl');
    const row = await prisma.notification.findUniqueOrThrow({ where: { id: n.id } });
    expect(row).toMatchObject({ status: 'SENT', attempts: 1, lastError: null });
    expect(await prisma.telegramDelivery.count({ where: { notificationId: n.id } })).toBe(2);
  });

  it('never sends duplicates: already SENT notifications are skipped', async () => {
    const n = await newNotification();
    const first = mockSender();
    await deliverNotification(n.id, first.sender);
    const second = mockSender();
    expect(await deliverNotification(n.id, second.sender)).toBe('already_sent');
    expect(second.calls).toHaveLength(0);
  });

  it('on partial failure retries only the chats that did not receive it', async () => {
    const n = await newNotification();
    const flaky = mockSender((chat, attempt) => (chat === '222222' && attempt === 1 ? tgError(502, 'Bad Gateway') : 'ok'));
    await expect(deliverNotification(n.id, flaky.sender)).rejects.toThrow(/Bad Gateway/);
    let row = await prisma.notification.findUniqueOrThrow({ where: { id: n.id } });
    expect(row).toMatchObject({ status: 'PENDING', attempts: 1 });
    expect(row.lastError).toContain('Bad Gateway');

    expect(await deliverNotification(n.id, flaky.sender)).toBe('sent');
    expect(flaky.delivered.filter((d) => d.chatId === '111111')).toHaveLength(1); // no duplicate
    expect(flaky.delivered.filter((d) => d.chatId === '222222')).toHaveLength(1);
    row = await prisma.notification.findUniqueOrThrow({ where: { id: n.id } });
    expect(row).toMatchObject({ status: 'SENT', attempts: 2, lastError: null });
  });

  it('honours Telegram 429 retry_after', async () => {
    const n = await newNotification();
    const limited = mockSender(() => tgError(429, 'Too Many Requests: retry after 3', 3));
    const err = await deliverNotification(n.id, limited.sender).catch((e) => e);
    expect(err).toBeInstanceOf(RetryLaterError);
    expect(err.retryAfterMs).toBe(4000);
  });

  it('marks FAILED without retry when every chat rejects permanently', async () => {
    const n = await newNotification();
    const blocked = mockSender(() => tgError(403, 'Forbidden: bot was blocked by the user'));
    await expect(deliverNotification(n.id, blocked.sender)).rejects.toBeInstanceOf(PermanentDeliveryError);
    const row = await prisma.notification.findUniqueOrThrow({ where: { id: n.id } });
    expect(row.status).toBe('FAILED');
    expect(row.lastError).toContain('blocked');
  });
});

describe('notification worker (BullMQ)', () => {
  it('retries with backoff until Telegram recovers, without duplicates', async () => {
    const n = await newNotification(); // already enqueued by order creation
    const down = mockSender((_chat, attempt) => (attempt <= 2 ? tgError(500, 'Internal Server Error') : 'ok'));
    worker = startNotificationWorker(down.sender, { backoff: () => 50 });

    await expect.poll(async () => (await prisma.notification.findUniqueOrThrow({ where: { id: n.id } })).status, { timeout: 10_000 }).toBe('SENT');
    const row = await prisma.notification.findUniqueOrThrow({ where: { id: n.id } });
    expect(row.attempts).toBe(3);
    expect(down.delivered).toHaveLength(2);
    expect(new Set(down.delivered.map((d) => d.chatId)).size).toBe(2);
  });

  it('marks the notification FAILED after the retry budget is exhausted, and it can be retried manually', async () => {
    const n = await newNotification();
    const dead = mockSender(() => tgError(503, 'Service Unavailable'));
    worker = startNotificationWorker(dead.sender, { backoff: () => 10 });
    await expect.poll(async () => (await prisma.notification.findUniqueOrThrow({ where: { id: n.id } })).status, { timeout: 15_000 }).toBe('FAILED');
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: n.id } })).attempts).toBe(10);
    await worker.close();

    // Admin sees it in the failed list and re-queues it once Telegram is back.
    const t = await tokens();
    const list = await request(getApp()).get('/api/v1/admin/notifications?status=FAILED').set('Authorization', `Bearer ${t.admin}`);
    expect(list.body.data[0]).toMatchObject({ id: n.id, status: 'FAILED', orderNumber: 1001 });
    const managerRetry = await request(getApp()).post(`/api/v1/admin/notifications/${n.id}/retry`).set('Authorization', `Bearer ${t.manager}`);
    expect(managerRetry.status).toBe(403);
    const retry = await request(getApp()).post(`/api/v1/admin/notifications/${n.id}/retry`).set('Authorization', `Bearer ${t.admin}`);
    expect(retry.status).toBe(200);

    const healthy = mockSender();
    worker = startNotificationWorker(healthy.sender, { backoff: () => 10 });
    await expect.poll(async () => (await prisma.notification.findUniqueOrThrow({ where: { id: n.id } })).status, { timeout: 10_000 }).toBe('SENT');
    expect(healthy.delivered).toHaveLength(2);
  });

  it('outbox sweeper enqueues notifications that never reached the queue', async () => {
    const n = await newNotification();
    await notificationQueue().obliterate({ force: true }); // simulate "Redis was down at order time"
    await notificationQueue().resume();
    await prisma.$executeRaw`UPDATE notifications SET "updatedAt" = now() - interval '5 minutes' WHERE id = ${n.id}::uuid`;
    expect(await sweepPendingNotifications()).toBe(1);
    expect(await notificationQueue().getJob(n.id)).toBeTruthy();
    expect(await sweepPendingNotifications()).toBe(1); // still pending, but no second job is created
    expect(await notificationQueue().getJobCounts('waiting')).toEqual({ waiting: 1 });
  });
});
