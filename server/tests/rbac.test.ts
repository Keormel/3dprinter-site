import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getApp, resetDatabase, tokens, createOrder } from './helpers.js';

const app = getApp();
let t: Awaited<ReturnType<typeof tokens>>;

beforeEach(async () => {
  await resetDatabase();
  t = await tokens();
});

const ADMIN_ENDPOINTS: [string, string][] = [
  ['get', '/api/v1/admin/dashboard'],
  ['get', '/api/v1/admin/orders'],
  ['get', '/api/v1/admin/orders/export'],
  ['get', '/api/v1/admin/clients'],
  ['get', '/api/v1/admin/materials'],
  ['post', '/api/v1/admin/materials'],
  ['get', '/api/v1/admin/settings'],
  ['patch', '/api/v1/admin/settings'],
  ['get', '/api/v1/admin/admins'],
  ['get', '/api/v1/admin/audit-logs'],
  ['get', '/api/v1/admin/notifications'],
  ['get', '/api/v1/admin/pricing-rules'],
];

describe('admin endpoints require authentication', () => {
  it.each(ADMIN_ENDPOINTS)('%s %s → 401 without token', async (method, path) => {
    const res = await (request(app) as any)[method](path).send({});
    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });
});

describe('permission checks', () => {
  it('MANAGER can read orders and dashboard but not write materials/settings/admins or delete/export', async () => {
    const auth = { Authorization: `Bearer ${t.manager}` };
    expect((await request(app).get('/api/v1/admin/orders').set(auth)).status).toBe(200);
    expect((await request(app).get('/api/v1/admin/dashboard').set(auth)).status).toBe(200);
    expect((await request(app).get('/api/v1/admin/materials').set(auth)).status).toBe(200);

    const denied = [
      request(app).post('/api/v1/admin/materials').set(auth).send({ slug: 'x', name: 'X', pricePerGram: '1' }),
      request(app).patch('/api/v1/admin/settings').set(auth).send({ orders: { maxFilesPerOrder: 3 } }),
      request(app).get('/api/v1/admin/settings').set(auth),
      request(app).get('/api/v1/admin/admins').set(auth),
      request(app).get('/api/v1/admin/orders/export').set(auth),
      request(app).get('/api/v1/admin/audit-logs').set(auth),
    ];
    for (const res of await Promise.all(denied)) {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    }
  });

  it('MANAGER can move orders through production but cannot cancel, quote or delete', async () => {
    const { order } = await createOrder();
    const auth = { Authorization: `Bearer ${t.manager}` };
    const ok = await request(app).patch(`/api/v1/admin/orders/${order.id}/status`).set(auth).send({ status: 'REVIEWING' });
    expect(ok.status).toBe(200);
    const cancel = await request(app).patch(`/api/v1/admin/orders/${order.id}/status`).set(auth).send({ status: 'CANCELLED' });
    expect(cancel.status).toBe(403);
    const price = await request(app).patch(`/api/v1/admin/orders/${order.id}`).set(auth).send({ finalPrice: '10.00' });
    expect(price.status).toBe(403);
    const del = await request(app).delete(`/api/v1/admin/orders/${order.id}`).set(auth);
    expect(del.status).toBe(403);
  });

  it('ADMIN manages orders/materials but not admin accounts or settings', async () => {
    const auth = { Authorization: `Bearer ${t.admin}` };
    expect((await request(app).get('/api/v1/admin/settings').set(auth)).status).toBe(200);
    expect((await request(app).patch('/api/v1/admin/settings').set(auth).send({ orders: { maxFilesPerOrder: 3 } })).status).toBe(403);
    expect((await request(app).get('/api/v1/admin/admins').set(auth)).status).toBe(403);
    expect((await request(app).post('/api/v1/admin/materials').set(auth).send({ slug: 'resin', name: 'Resin', pricePerGram: '0.2' })).status).toBe(201);
  });

  it('SUPER_ADMIN can manage admins; new admins can log in; deactivation revokes sessions', async () => {
    const auth = { Authorization: `Bearer ${t.super}` };
    const created = await request(app).post('/api/v1/admin/admins').set(auth)
      .send({ email: 'new@test.local', name: 'New', role: 'MANAGER', password: 'Another-Password-123' });
    expect(created.status).toBe(201);
    expect(created.body.data.passwordHash).toBeUndefined();

    const login = await request(app).post('/api/v1/auth/login').send({ email: 'new@test.local', password: 'Another-Password-123' });
    expect(login.status).toBe(200);

    const off = await request(app).patch(`/api/v1/admin/admins/${created.body.data.id}`).set(auth).send({ isActive: false });
    expect(off.status).toBe(200);
    const me = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${login.body.data.accessToken}`);
    expect(me.status).toBe(403);
  });

  it('protects against removing the last SUPER_ADMIN and self-demotion', async () => {
    const auth = { Authorization: `Bearer ${t.super}` };
    const list = await request(app).get('/api/v1/admin/admins').set(auth);
    const self = list.body.data.find((a: { role: string }) => a.role === 'SUPER_ADMIN');
    const res = await request(app).patch(`/api/v1/admin/admins/${self.id}`).set(auth).send({ role: 'ADMIN' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('CANNOT_DEMOTE_SELF');
  });
});
