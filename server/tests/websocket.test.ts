import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { attachSocketServer } from '../src/websocket/socket.js';
import { getApp, resetDatabase, tokens, createOrder } from './helpers.js';
import { signAccessToken } from '../src/modules/auth/tokens.js';

let server: Server;
let url: string;
let realtime: ReturnType<typeof attachSocketServer>;
const sockets: Socket[] = [];

beforeAll(async () => {
  server = createServer(getApp());
  realtime = attachSocketServer(server);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  url = `http://localhost:${(server.address() as AddressInfo).port}`;
  await new Promise((r) => setTimeout(r, 200)); // let the Redis subscriber attach
});
afterAll(async () => {
  sockets.forEach((s) => s.disconnect());
  await realtime.close();
  await new Promise((r) => server.close(r));
});
beforeEach(resetDatabase);

function open(token?: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = connect(`${url}/admin`, { auth: token ? { token } : {}, transports: ['websocket'], reconnection: false });
    sockets.push(s);
    s.on('ready', () => resolve(s));
    s.on('connect_error', reject);
  });
}

const next = <T = Record<string, unknown>>(s: Socket, event: string, ms = 5000) =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no ${event}`)), ms);
    s.once(event, (p: T) => { clearTimeout(timer); resolve(p); });
  });

describe('Socket.IO /admin namespace', () => {
  it('rejects connections without a valid token', async () => {
    await expect(open()).rejects.toThrow();
    await expect(open('not-a-jwt')).rejects.toThrow();
  });

  it('pushes order.created, dashboard.updated and order.status.changed to admins', async () => {
    const t = await tokens();
    const s = await open(t.admin);
    const created = next(s, 'order.created');
    const dashboard = next(s, 'dashboard.updated');
    const notification = next(s, 'notification.created');
    const { order } = await createOrder();
    const payload = await created;
    expect(payload).toMatchObject({ id: order.id, orderNumber: 1001, status: 'NEW', clientName: 'Alex' });
    expect(payload).not.toHaveProperty('email');
    expect(await dashboard).toMatchObject({ reason: 'order.created' });
    expect(await notification).toMatchObject({ type: 'ORDER_CREATED', orderId: order.id });

    const changed = next(s, 'order.status.changed');
    await request(getApp()).patch(`/api/v1/admin/orders/${order.id}/status`).set('Authorization', `Bearer ${t.admin}`).send({ status: 'REVIEWING' });
    expect(await changed).toMatchObject({ id: order.id, oldStatus: 'NEW', newStatus: 'REVIEWING', changedBy: 'admin@test.local' });
  });

  it('respects permissions: MANAGER does not receive notification events', async () => {
    const t = await tokens();
    const manager = await open(t.manager);
    let gotNotification = false;
    manager.on('notification.created', () => { gotNotification = true; });
    const created = next(manager, 'order.created');
    await createOrder();
    await created;
    await new Promise((r) => setTimeout(r, 300));
    expect(gotNotification).toBe(false);
  });

  it('disconnects sockets of a deactivated admin', async () => {
    const t = await tokens();
    const victim = await open(t.manager);
    const disconnected = next(victim, 'disconnect');
    const list = await request(getApp()).get('/api/v1/admin/admins').set('Authorization', `Bearer ${t.super}`);
    const manager = list.body.data.find((a: { role: string }) => a.role === 'MANAGER');
    await request(getApp()).patch(`/api/v1/admin/admins/${manager.id}`).set('Authorization', `Bearer ${t.super}`).send({ isActive: false });
    await disconnected;
    await expect(open(t.manager)).rejects.toThrow();
  });

  it('accepts a refreshed token over the open connection', async () => {
    const t = await tokens();
    const s = await open(t.admin);
    const me = await request(getApp()).get('/api/v1/auth/me').set('Authorization', `Bearer ${t.admin}`);
    const fresh = signAccessToken(me.body.data.id, 'ADMIN').token;
    const ack = await new Promise((resolve) => s.emit('auth.refresh', fresh, resolve));
    expect(ack).toEqual({ ok: true });
  });
});
