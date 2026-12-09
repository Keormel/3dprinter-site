import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/database/prisma.js';
import { notificationQueue } from '../src/modules/notifications/queue.js';
import { getApp, orderBody, resetDatabase, uploadFile, createOrder } from './helpers.js';

const app = getApp();
beforeEach(resetDatabase);

describe('POST /api/v1/orders', () => {
  it('creates client, order, items, history, files and a notification in one go', async () => {
    const file = await uploadFile();
    expect(file.confirm.status).toBe(200);
    expect(file.confirm.body.data).toMatchObject({ status: 'UPLOADED', mimeType: 'model/stl', extension: 'stl' });

    const res = await request(app).post('/api/v1/orders').set('Idempotency-Key', randomUUID())
      .send(orderBody([{ uploadId: file.uploadId, uploadToken: file.uploadToken }]));
    expect(res.status).toBe(201);
    const data = res.body.data;
    expect(data.orderNumber).toBe(1001);
    expect(data.status).toBe('NEW');
    expect(data.estimatedPrice).toMatch(/^\d+\.\d{2}$/);
    expect(data.currency).toBe('EUR');
    expect(data.trackingToken.length).toBeGreaterThanOrEqual(30);
    expect(data.trackingUrl).toBe(`http://localhost:5173/track/${data.trackingToken}`);
    expect(data.estimate.isPreliminary).toBe(true);
    expect(data.files).toHaveLength(1);

    const order = await prisma.order.findUniqueOrThrow({
      where: { orderNumber: 1001 },
      include: { client: true, items: true, files: true, statusHistory: true, notifications: true },
    });
    expect(order.client).toMatchObject({ email: 'alex@example.com', name: 'Alex', phone: '+37360000000' });
    expect(order.items[0]).toMatchObject({ materialNameSnapshot: 'PLA', color: 'black', quantity: 3, printQuality: 'HIGH', infillPercentage: 20 });
    expect(order.items[0]!.layerHeight.toString()).toBe('0.16');
    expect(order.items[0]!.pricePerGramSnapshot.toString()).toBe('0.05');
    expect(order.estimatedPrice.toFixed(2)).toBe(data.estimatedPrice);
    expect(order.files[0]!.orderId).toBe(order.id);
    expect(order.statusHistory).toHaveLength(1);
    expect(order.statusHistory[0]).toMatchObject({ oldStatus: null, newStatus: 'NEW', actorType: 'CLIENT' });
    expect(order.trackingTokenHash).not.toBe(data.trackingToken);

    expect(order.notifications).toHaveLength(1);
    expect(order.notifications[0]).toMatchObject({ type: 'ORDER_CREATED', channel: 'TELEGRAM', status: 'PENDING' });
    const job = await notificationQueue().getJob(order.notifications[0]!.id);
    expect(job?.data).toEqual({ notificationId: order.notifications[0]!.id });
  });

  it('ignores any price sent by the client — prices are computed on the server', async () => {
    const file = await uploadFile();
    const res = await request(app).post('/api/v1/orders').set('Idempotency-Key', randomUUID())
      .send({ ...orderBody([{ uploadId: file.uploadId, uploadToken: file.uploadToken }]), estimatedPrice: '0.01' });
    expect(res.status).toBe(400); // unknown fields are rejected (mass-assignment protection)
    const res2 = await request(app).post('/api/v1/orders').set('Idempotency-Key', randomUUID())
      .send(orderBody([{ uploadId: file.uploadId, uploadToken: file.uploadToken }], {
        items: [{ materialId: 'pla', color: 'black', quantity: 1, finalPrice: '0.01' }],
      }));
    expect(res2.status).toBe(400);
  });

  it('reuses an existing client by e-mail without overwriting their data', async () => {
    await createOrder();
    const { order } = await createOrder({ client: { name: 'Mallory', email: 'ALEX@example.com', phone: '+10000000000' } });
    const clients = await prisma.client.findMany();
    expect(clients).toHaveLength(1);
    expect(clients[0]).toMatchObject({ name: 'Alex', phone: '+37360000000' });
    expect(order.clientId).toBe(clients[0]!.id);
  });

  describe('idempotency', () => {
    it('returns the same order for a repeated request instead of creating a duplicate', async () => {
      const file = await uploadFile();
      const key = randomUUID();
      const body = orderBody([{ uploadId: file.uploadId, uploadToken: file.uploadToken }]);
      const first = await request(app).post('/api/v1/orders').set('Idempotency-Key', key).send(body);
      const second = await request(app).post('/api/v1/orders').set('Idempotency-Key', key).send(body);
      expect(first.status).toBe(201);
      expect(second.status).toBe(201);
      expect(second.headers['idempotent-replayed']).toBe('true');
      expect(second.body.data.orderNumber).toBe(first.body.data.orderNumber);
      expect(second.body.data.trackingToken).toBe(first.body.data.trackingToken);
      expect(await prisma.order.count()).toBe(1);
      expect(await prisma.notification.count()).toBe(1);
    });

    it('handles concurrent duplicates (double click) safely', async () => {
      const file = await uploadFile();
      const key = randomUUID();
      const body = orderBody([{ uploadId: file.uploadId, uploadToken: file.uploadToken }]);
      const results = await Promise.all([1, 2, 3].map(() => request(app).post('/api/v1/orders').set('Idempotency-Key', key).send(body)));
      expect(await prisma.order.count()).toBe(1);
      // Every concurrent duplicate gets the same successful response.
      for (const r of results) {
        expect(r.status).toBe(201);
        expect(r.body.data.orderNumber).toBe(1001);
        expect(r.body.data.trackingToken).toBe(results[0]!.body.data.trackingToken);
      }
      expect(await prisma.client.count()).toBe(1);
    });

    it('rejects reuse of a key with a different body', async () => {
      const { file } = await createOrder({}, 'fixed-key-1234567890');
      const res = await request(app).post('/api/v1/orders').set('Idempotency-Key', 'fixed-key-1234567890')
        .send(orderBody([{ uploadId: file.uploadId, uploadToken: file.uploadToken }], { comment: 'different' }));
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    });

    it('requires the Idempotency-Key header', async () => {
      const file = await uploadFile();
      const res = await request(app).post('/api/v1/orders').send(orderBody([{ uploadId: file.uploadId, uploadToken: file.uploadToken }]));
      expect(res.status).toBe(400);
    });
  });

  describe('validation', () => {
    it('rejects unavailable materials, unknown materials and unavailable colors', async () => {
      const file = await uploadFile();
      const ref = [{ uploadId: file.uploadId, uploadToken: file.uploadToken }];
      const send = (items: unknown[]) => request(app).post('/api/v1/orders').set('Idempotency-Key', randomUUID()).send(orderBody(ref, { items }));
      expect((await send([{ materialId: 'nylon', color: 'black', quantity: 1 }])).body.error.code).toBe('MATERIAL_UNAVAILABLE');
      expect((await send([{ materialId: 'unobtainium', color: 'black', quantity: 1 }])).body.error.code).toBe('MATERIAL_NOT_FOUND');
      expect((await send([{ materialId: 'pla', color: 'retired', quantity: 1 }])).body.error.code).toBe('COLOR_NOT_AVAILABLE');
      expect((await send([{ materialId: 'pla', color: 'black', quantity: 101 }])).body.error.code).toBe('QUANTITY_TOO_LARGE');
      expect((await send([{ materialId: 'pla', color: 'black', quantity: 0 }])).status).toBe(400);
      expect(await prisma.order.count()).toBe(0);
    });

    it('requires a confirmed upload and the matching upload token', async () => {
      const presign = await request(app).post('/api/v1/uploads/presign').send({ fileName: 'a.stl', fileSize: 134 });
      const { uploadId, uploadToken } = presign.body.data;
      const unconfirmed = await request(app).post('/api/v1/orders').set('Idempotency-Key', randomUUID()).send(orderBody([{ uploadId, uploadToken }]));
      expect(unconfirmed.body.error.code).toBe('UPLOAD_NOT_CONFIRMED');

      const file = await uploadFile();
      const wrongToken = await request(app).post('/api/v1/orders').set('Idempotency-Key', randomUUID())
        .send(orderBody([{ uploadId: file.uploadId, uploadToken: uploadToken }]));
      expect(wrongToken.status).toBe(404);
      expect(wrongToken.body.error.code).toBe('UPLOAD_NOT_FOUND');
      expect(await prisma.order.count()).toBe(0);
    });

    it('rolls back the whole order when a file is already attached elsewhere', async () => {
      const { file } = await createOrder();
      const res = await request(app).post('/api/v1/orders').set('Idempotency-Key', randomUUID())
        .send(orderBody([{ uploadId: file.uploadId, uploadToken: file.uploadToken }], { client: { name: 'Bob', email: 'bob@example.com' } }));
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('UPLOAD_ALREADY_ATTACHED');
      expect(await prisma.order.count()).toBe(1);
      expect(await prisma.client.count({ where: { email: 'bob@example.com' } })).toBe(0); // transaction rolled back
    });

    it('enforces the max files per order setting', async () => {
      await prisma.setting.create({ data: { key: 'orders', value: { maxFilesPerOrder: 1 } } });
      const { invalidateSettingsCache } = await import('../src/modules/settings/settings.service.js');
      invalidateSettingsCache();
      const a = await uploadFile();
      const b = await uploadFile();
      const res = await request(app).post('/api/v1/orders').set('Idempotency-Key', randomUUID())
        .send(orderBody([{ uploadId: a.uploadId, uploadToken: a.uploadToken }, { uploadId: b.uploadId, uploadToken: b.uploadToken }]));
      expect(res.body.error.code).toBe('TOO_MANY_FILES');
    });
  });

  it('still creates the order when Telegram/queue is unavailable (outbox keeps it)', async () => {
    const queue = notificationQueue();
    const original = queue.add.bind(queue);
    queue.add = (() => Promise.reject(new Error('Redis down'))) as typeof queue.add;
    try {
      const { res, order } = await createOrder();
      expect(res.status).toBe(201);
      const n = await prisma.notification.findFirstOrThrow({ where: { orderId: order.id } });
      expect(n.status).toBe('PENDING'); // the outbox sweeper will enqueue it later
    } finally {
      queue.add = original;
    }
  });
});

describe('GET /api/v1/orders/track/:token', () => {
  it('shows public order info without internal data', async () => {
    const { res, order } = await createOrder();
    await prisma.order.update({ where: { id: order.id }, data: { adminComment: 'SECRET internal note', finalPrice: '99.00' } });
    const track = await request(app).get(`/api/v1/orders/track/${res.body.data.trackingToken}`);
    expect(track.status).toBe(200);
    const d = track.body.data;
    expect(d).toMatchObject({ orderNumber: 1001, status: 'NEW', currency: 'EUR' });
    expect(d.statusLabel.ru).toBe('Заявка получена');
    expect(d.finalPrice).toBeNull(); // not confirmed yet
    expect(d.items[0]).toMatchObject({ material: 'PLA', color: 'black', quantity: 3 });
    expect(d.history).toHaveLength(1);
    const json = JSON.stringify(d);
    expect(json).not.toContain('SECRET');
    expect(json).not.toContain(order.id);
    expect(json).not.toContain('alex@example.com');
    expect(json).not.toContain('+37360000000');
    expect(d.id).toBeUndefined();
    expect(track.headers['cache-control']).toBe('no-store');
  });

  it('shows the confirmed price once quoted', async () => {
    const { res, order } = await createOrder();
    await prisma.order.update({ where: { id: order.id }, data: { finalPrice: '99.00', priceConfirmedAt: new Date(), status: 'QUOTED' } });
    const track = await request(app).get(`/api/v1/orders/track/${res.body.data.trackingToken}`);
    expect(track.body.data.finalPrice).toBe('99.00');
  });

  it('returns 404 for unknown tokens and validates format', async () => {
    expect((await request(app).get('/api/v1/orders/track/' + 'a'.repeat(32))).status).toBe(404);
    expect((await request(app).get('/api/v1/orders/track/1001')).status).toBe(400);
  });
});
