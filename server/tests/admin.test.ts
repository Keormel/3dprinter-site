import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/database/prisma.js';
import { getApp, resetDatabase, tokens, createOrder } from './helpers.js';

const app = getApp();
let t: Awaited<ReturnType<typeof tokens>>;
const as = (token: string) => ({ Authorization: `Bearer ${token}` });

beforeEach(async () => {
  await resetDatabase();
  t = await tokens();
});

describe('admin order list', () => {
  it('paginates, searches, filters and sorts', async () => {
    const a = await createOrder();
    const b = await createOrder({ client: { name: 'Maria Petrova', email: 'maria@example.com' }, items: [{ materialId: 'petg', color: 'white', quantity: 1 }] });
    await createOrder({ client: { name: 'Ion', email: 'ion@example.com' } });
    await prisma.order.update({ where: { id: b.order.id }, data: { status: 'REVIEWING' } });

    const all = await request(app).get('/api/v1/admin/orders?pageSize=2').set(as(t.manager));
    expect(all.status).toBe(200);
    expect(all.body.data).toHaveLength(2);
    expect(all.body.meta.pagination).toEqual({ page: 1, pageSize: 2, total: 3, totalPages: 2 });
    expect(all.body.data[0].orderNumber).toBe(1003); // newest first

    const page2 = await request(app).get('/api/v1/admin/orders?pageSize=2&page=2').set(as(t.manager));
    expect(page2.body.data).toHaveLength(1);

    const byNumber = await request(app).get('/api/v1/admin/orders?search=%231001').set(as(t.manager));
    expect(byNumber.body.data.map((o: { orderNumber: number }) => o.orderNumber)).toEqual([1001]);

    const byClient = await request(app).get('/api/v1/admin/orders?search=petrova').set(as(t.manager));
    expect(byClient.body.data).toHaveLength(1);
    expect(byClient.body.data[0].client.email).toBe('maria@example.com');

    const byStatus = await request(app).get('/api/v1/admin/orders?status=REVIEWING,IN_PRODUCTION').set(as(t.manager));
    expect(byStatus.body.data.map((o: { id: string }) => o.id)).toEqual([b.order.id]);

    const byMaterial = await request(app).get('/api/v1/admin/orders?materialId=petg').set(as(t.manager));
    expect(byMaterial.body.data).toHaveLength(1);
    expect(byMaterial.body.data[0].materials).toEqual(['PETG']);

    const asc = await request(app).get('/api/v1/admin/orders?sortBy=orderNumber&sortOrder=asc').set(as(t.manager));
    expect(asc.body.data.map((o: { orderNumber: number }) => o.orderNumber)).toEqual([1001, 1002, 1003]);

    const future = await request(app).get('/api/v1/admin/orders?dateFrom=2099-01-01').set(as(t.manager));
    expect(future.body.data).toHaveLength(0);
    const today = new Date().toISOString().slice(0, 10);
    const range = await request(app).get(`/api/v1/admin/orders?dateFrom=${today}&dateTo=${today}`).set(as(t.manager));
    expect(range.body.meta.pagination.total).toBe(3);

    expect((await request(app).get('/api/v1/admin/orders?status=BOGUS').set(as(t.manager))).status).toBe(400);
    expect((await request(app).get('/api/v1/admin/orders?status=PAID').set(as(t.manager))).status).toBe(400); // removed status
    const websiteOnly = await request(app).get('/api/v1/admin/orders?source=WEBSITE').set(as(t.manager));
    expect(websiteOnly.body.meta.pagination.total).toBe(3);
    const telegramOnly = await request(app).get('/api/v1/admin/orders?source=TELEGRAM').set(as(t.manager));
    expect(telegramOnly.body.data).toHaveLength(0);
    expect(all.body.data[0].source).toBe('WEBSITE');
    expect((await request(app).get('/api/v1/admin/orders?sortBy=passwordHash').set(as(t.manager))).status).toBe(400);
    expect(a.order).toBeDefined();
  });
});

describe('order lifecycle through the admin API', () => {
  it('runs NEW → REVIEWING → IN_PRODUCTION → COMPLETED → SHIPPED with history and side effects', async () => {
    const { order, res: created } = await createOrder();
    const id = order.id;
    const status = (s: string, token = t.admin) => request(app).patch(`/api/v1/admin/orders/${id}/status`).set(as(token)).send({ status: s });

    expect((await status('COMPLETED')).body.error.code).toBe('INVALID_STATUS_TRANSITION');
    expect((await status('QUOTED')).status).toBe(400); // price-related statuses no longer exist
    expect((await status('REVIEWING')).status).toBe(200);

    const commented = await request(app).patch(`/api/v1/admin/orders/${id}`).set(as(t.admin)).send({ adminComment: 'Check walls' });
    expect(commented.status).toBe(200);
    expect(commented.body.data.adminComment).toBe('Check walls');
    expect((await request(app).patch(`/api/v1/admin/orders/${id}`).set(as(t.admin)).send({ finalPrice: '45' })).status).toBe(400);

    for (const s of ['IN_PRODUCTION', 'COMPLETED']) expect((await status(s, t.manager)).status).toBe(200);
    const row = await prisma.order.findUniqueOrThrow({ where: { id } });
    expect(row.completedAt).not.toBeNull();
    expect((await status('SHIPPED', t.manager)).status).toBe(200);
    expect((await status('CANCELLED')).body.error.code).toBe('INVALID_STATUS_TRANSITION');

    const history = await request(app).get(`/api/v1/admin/orders/${id}/history`).set(as(t.manager));
    expect(history.body.data.map((h: { newStatus: string }) => h.newStatus)).toEqual([
      'NEW', 'REVIEWING', 'IN_PRODUCTION', 'COMPLETED', 'SHIPPED',
    ]);
    expect(history.body.data[1]).toMatchObject({ oldStatus: 'NEW', actorType: 'ADMIN', actorLabel: 'admin@test.local', changedBy: { name: 'Admin' } });
    expect(await prisma.auditLog.count({ where: { action: 'order.status_change', entityId: id } })).toBe(4);

    // Public tracking shows the full public history, but no internal comment.
    const track = await request(app).get(`/api/v1/orders/track/${created.body.data.trackingToken}`);
    expect(track.body.data.history).toHaveLength(5);
    expect(JSON.stringify(track.body.data)).not.toContain('Check walls');
  });

  it('prevents lost updates when two admins change status concurrently', async () => {
    const { order } = await createOrder();
    const [r1, r2] = await Promise.all([
      request(app).patch(`/api/v1/admin/orders/${order.id}/status`).set(as(t.admin)).send({ status: 'REVIEWING' }),
      request(app).patch(`/api/v1/admin/orders/${order.id}/status`).set(as(t.super)).send({ status: 'CANCELLED' }),
    ]);
    const codes = [r1.status, r2.status].sort();
    expect(codes[0]).toBe(200);
    expect([409, 422]).toContain(codes[1]);
    expect(await prisma.orderStatusHistory.count({ where: { orderId: order.id } })).toBe(2);
  });

  it('returns details, notes, allowed transitions and supports soft delete', async () => {
    const { order } = await createOrder();
    const note = await request(app).post(`/api/v1/admin/orders/${order.id}/notes`).set(as(t.manager)).send({ content: 'Client called' });
    expect(note.status).toBe(201);

    const detail = await request(app).get(`/api/v1/admin/orders/${order.id}`).set(as(t.manager));
    expect(detail.status).toBe(200);
    expect(detail.body.data.notes[0]).toMatchObject({ content: 'Client called', admin: { name: 'Manager' } });
    expect(detail.body.data.allowedTransitions).toEqual(['REVIEWING']); // manager-filtered
    expect(detail.body.data.client.email).toBe('alex@example.com');
    expect(detail.body.data.files[0].status).toBe('UPLOADED');
    expect(detail.body.data).toMatchObject({ source: 'WEBSITE', telegramUserId: null });
    expect(detail.body.data.wallet).toBeUndefined();
    expect(JSON.stringify(detail.body.data)).not.toMatch(/price|currency|payment/i);
    expect((await request(app).get(`/api/v1/admin/orders/${order.id}`).set(as(t.admin))).body.data.allowedTransitions)
      .toEqual(['REVIEWING', 'CANCELLED']);

    expect((await request(app).delete(`/api/v1/admin/orders/${order.id}`).set(as(t.admin))).status).toBe(204);
    expect((await request(app).get(`/api/v1/admin/orders/${order.id}`).set(as(t.admin))).status).toBe(404);
    expect((await request(app).get('/api/v1/admin/orders').set(as(t.admin))).body.data).toHaveLength(0);
    const still = await prisma.order.findUniqueOrThrow({ where: { id: order.id }, include: { statusHistory: true } });
    expect(still.deletedAt).not.toBeNull();
    expect(still.statusHistory.length).toBe(1);
  });

  it('rejects mass assignment of protected fields', async () => {
    const { order } = await createOrder();
    const res = await request(app).patch(`/api/v1/admin/orders/${order.id}`).set(as(t.admin)).send({ status: 'SHIPPED', orderNumber: 1 });
    expect(res.status).toBe(400);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('NEW');
  });

  it('issues a new tracking link and invalidates the old one', async () => {
    const { order, res } = await createOrder();
    const rotated = await request(app).post(`/api/v1/admin/orders/${order.id}/tracking-link`).set(as(t.admin));
    expect(rotated.status).toBe(201);
    expect((await request(app).get(`/api/v1/orders/track/${res.body.data.trackingToken}`)).status).toBe(404);
    expect((await request(app).get(`/api/v1/orders/track/${rotated.body.data.trackingToken}`)).status).toBe(200);
  });
});

describe('CSV export', () => {
  it('exports filtered orders with escaping', async () => {
    await createOrder({ client: { name: '=cmd|calc', email: 'evil@example.com' } });
    await createOrder();
    const res = await request(app).get('/api/v1/admin/orders/export?search=evil').set(as(t.admin));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="orders-\d{4}-\d{2}-\d{2}\.csv"/);
    const lines = res.text.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0]).toContain('orderNumber,createdAt,status');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("'=cmd|calc");
    expect(await prisma.auditLog.count({ where: { action: 'order.export' } })).toBe(1);
  });
});

describe('dashboard', () => {
  it('returns totals, status/source breakdown, order series, popular materials and recent orders', async () => {
    const a = await createOrder();
    await createOrder({ items: [{ materialId: 'petg', color: 'white', quantity: 5 }] });
    const c = await createOrder();
    await prisma.order.update({ where: { id: a.order.id }, data: { status: 'IN_PRODUCTION' } });
    await prisma.order.update({ where: { id: c.order.id }, data: { status: 'REVIEWING' } });

    const res = await request(app).get('/api/v1/admin/dashboard?period=7d').set(as(t.manager));
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.totals).toEqual({
      totalOrders: 3, newOrders: 1, ordersInReview: 1, ordersInProduction: 1, completedOrders: 0, cancelledOrders: 0,
    });
    expect(d.ordersByStatus.find((s: { status: string }) => s.status === 'NEW').count).toBe(1);
    expect(d.ordersBySource).toEqual([{ source: 'WEBSITE', count: 3 }, { source: 'TELEGRAM', count: 0 }]);
    expect(d.range.granularity).toBe('day');
    expect(d.ordersByPeriod.length).toBeGreaterThanOrEqual(7);
    const today = d.ordersByPeriod.find((p: { orders: number }) => p.orders > 0);
    expect(today).toEqual({ period: expect.any(String), orders: 3 });
    expect(JSON.stringify(d)).not.toMatch(/revenue|price|currency|payment/i);
    expect(d.popularMaterials[0]).toMatchObject({ name: 'PLA', quantity: 6, orders: 2 });
    expect(d.recentOrders).toHaveLength(3);

    const year = await request(app).get('/api/v1/admin/dashboard?period=365d').set(as(t.manager));
    expect(year.body.data.range.granularity).toBe('month');
  });
});

describe('clients', () => {
  it('lists, shows, lists orders of and updates clients', async () => {
    const { order } = await createOrder();
    const list = await request(app).get('/api/v1/admin/clients?search=alex').set(as(t.manager));
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({ email: 'alex@example.com', orderCount: 1, telegramUserId: null });
    expect(list.body.data[0].wallet).toBeUndefined();
    expect(list.body.data[0].totalPaid).toBeUndefined();
    const id = list.body.data[0].id;

    expect((await request(app).get(`/api/v1/admin/clients/${id}`).set(as(t.manager))).body.data.orderCount).toBe(1);
    const orders = await request(app).get(`/api/v1/admin/clients/${id}/orders`).set(as(t.manager));
    expect(orders.body.data[0].id).toBe(order.id);

    expect((await request(app).patch(`/api/v1/admin/clients/${id}`).set(as(t.manager)).send({ name: 'X' })).status).toBe(403);
    const upd = await request(app).patch(`/api/v1/admin/clients/${id}`).set(as(t.admin)).send({ name: 'Alex Popescu', telegramUsername: '@alex_print' });
    expect(upd.body.data).toMatchObject({ name: 'Alex Popescu', telegramUsername: 'alex_print' });
  });
});

describe('materials', () => {
  it('public catalog hides unavailable materials and colors', async () => {
    const res = await request(app).get('/api/v1/materials');
    expect(res.body.data.map((m: { slug: string }) => m.slug)).toEqual(['pla', 'petg']);
    expect(res.body.data[0].colors.map((c: { code: string }) => c.code)).not.toContain('retired');
    expect((await request(app).get('/api/v1/materials/pla')).body.data.name).toBe('PLA');
    expect((await request(app).get('/api/v1/materials/zzz')).status).toBe(404);
  });

  it('archives materials referenced by orders instead of deleting; keeps snapshots', async () => {
    const { order } = await createOrder();
    const pla = await prisma.material.findUniqueOrThrow({ where: { slug: 'pla' } });
    await request(app).patch(`/api/v1/admin/materials/${pla.id}`).set(as(t.admin)).send({ name: 'PLA+' });
    expect((await request(app).patch(`/api/v1/admin/materials/${pla.id}`).set(as(t.admin)).send({ pricePerGram: '0.9' })).status).toBe(400);
    const del = await request(app).delete(`/api/v1/admin/materials/${pla.id}`).set(as(t.admin));
    expect(del.body.data).toEqual({ deleted: false, archived: true });
    const item = await prisma.orderItem.findFirstOrThrow({ where: { orderId: order.id } });
    expect(item.materialNameSnapshot).toBe('PLA');
    expect((await request(app).get('/api/v1/materials')).body.data.map((m: { slug: string }) => m.slug)).toEqual(['petg']);

    const created = await request(app).post('/api/v1/admin/materials').set(as(t.admin)).send({ slug: 'tpu', name: 'TPU', colors: [{ code: 'black', name: 'Black', hex: '#000000' }] });
    expect(created.status).toBe(201);
    expect((await request(app).post('/api/v1/admin/materials').set(as(t.admin)).send({ slug: 'tpu', name: 'Dup' })).status).toBe(409);
    const gone = await request(app).delete(`/api/v1/admin/materials/${created.body.data.id}`).set(as(t.admin));
    expect(gone.body.data).toEqual({ deleted: true, archived: false });
  });
});

describe('no pricing endpoints', () => {
  it('pricing routes are gone', async () => {
    expect((await request(app).post('/api/v1/pricing/estimate').send({ items: [] })).status).toBe(404);
    expect((await request(app).get('/api/v1/admin/pricing-rules').set(as(t.super))).status).toBe(404);
    const materials = await request(app).get('/api/v1/materials');
    expect(JSON.stringify(materials.body)).not.toMatch(/price|surcharge/i);
  });
});

describe('settings', () => {
  it('returns defaults, validates and applies partial updates', async () => {
    const get = await request(app).get('/api/v1/admin/settings').set(as(t.admin));
    expect(get.body.data.orders).toMatchObject({ maxFilesPerOrder: 10, maxFileSizeMb: 150 });
    const bad = await request(app).patch('/api/v1/admin/settings').set(as(t.super)).send({ orders: { maxFilesPerOrder: 0 } });
    expect(bad.status).toBe(400);
    const unknown = await request(app).patch('/api/v1/admin/settings').set(as(t.super)).send({ orders: { secret: true } });
    expect(unknown.status).toBe(400);
    const ok = await request(app).patch('/api/v1/admin/settings').set(as(t.super)).send({ orders: { acceptingOrders: false } });
    expect(ok.body.data.orders).toMatchObject({ acceptingOrders: false, maxFilesPerOrder: 10 });
    const presign = await request(app).post('/api/v1/uploads/presign').send({ fileName: 'a.stl', fileSize: 10 });
    expect(presign.body.error.code).toBe('ORDERS_PAUSED');
  });
});
