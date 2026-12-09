import request from 'supertest';
import type { Express } from 'express';
import { randomUUID } from 'node:crypto';
import { prisma } from '../src/database/prisma.js';
import { redis } from '../src/lib/redis.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { DEFAULT_PRICING_CONFIG } from '../src/modules/pricing/pricing.config.js';
import { invalidateSettingsCache } from '../src/modules/settings/settings.service.js';
import { createApp } from '../src/app.js';

export const PASSWORD = 'Test-Password-12345';
export const ADMINS = {
  super: 'super@test.local',
  admin: 'admin@test.local',
  manager: 'manager@test.local',
} as const;

let app: Express | undefined;
export function getApp(): Express {
  app ??= createApp();
  return app;
}

const COLORS = [
  { code: 'white', name: 'White', hex: '#ffffff', surchargePercent: 0, available: true },
  { code: 'black', name: 'Black', hex: '#000000', surchargePercent: 0, available: true },
  { code: 'gold', name: 'Gold', hex: '#d4af37', surchargePercent: 20, available: true },
  { code: 'retired', name: 'Retired', hex: '#123456', surchargePercent: 0, available: false },
];

let cachedHash: string | undefined;

/** Wipes all tables and Redis test DB, then seeds admins, materials and pricing. */
export async function resetDatabase(): Promise<void> {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
  await prisma.$executeRawUnsafe(`ALTER SEQUENCE "orders_orderNumber_seq" RESTART WITH 1001`);
  await redis().flushdb();
  invalidateSettingsCache();

  cachedHash ??= await hashPassword(PASSWORD);
  await prisma.admin.createMany({
    data: [
      { email: ADMINS.super, name: 'Super', role: 'SUPER_ADMIN', passwordHash: cachedHash },
      { email: ADMINS.admin, name: 'Admin', role: 'ADMIN', passwordHash: cachedHash },
      { email: ADMINS.manager, name: 'Manager', role: 'MANAGER', passwordHash: cachedHash },
    ],
  });
  await prisma.material.createMany({
    data: [
      { slug: 'pla', name: 'PLA', pricePerGram: '0.0500', colors: COLORS, sortOrder: 1 },
      { slug: 'petg', name: 'PETG', pricePerGram: '0.0600', colors: COLORS, sortOrder: 2 },
      { slug: 'nylon', name: 'Nylon', pricePerGram: '0.1000', colors: COLORS, available: false, sortOrder: 3 },
    ],
  });
  await prisma.pricingRule.create({ data: { name: 'Default', configuration: DEFAULT_PRICING_CONFIG, isActive: true } });
}

export async function login(email: string, password = PASSWORD) {
  const res = await request(getApp()).post('/api/v1/auth/login').send({ email, password });
  if (res.status !== 200) throw new Error(`login failed ${res.status} ${JSON.stringify(res.body)}`);
  const cookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('ps_refresh='))!;
  return { token: res.body.data.accessToken as string, cookie: cookie.split(';')[0]!, body: res.body };
}

export async function tokens() {
  const [s, a, m] = await Promise.all([login(ADMINS.super), login(ADMINS.admin), login(ADMINS.manager)]);
  return { super: s.token, admin: a.token, manager: m.token };
}

/** Minimal valid binary STL: header + 1 triangle. */
export function binaryStl(triangles = 1): Buffer {
  const buf = Buffer.alloc(84 + 50 * triangles);
  buf.write('binary stl test', 0, 'latin1');
  buf.writeUInt32LE(triangles, 80);
  return buf;
}

/** Runs the full presign → PUT to object storage → confirm flow. */
export async function uploadFile(content: Buffer = binaryStl(), fileName = 'model_3d.stl') {
  const app = getApp();
  const presign = await request(app).post('/api/v1/uploads/presign').send({ fileName, fileSize: content.length });
  if (presign.status !== 201) throw new Error(`presign failed: ${JSON.stringify(presign.body)}`);
  const { uploadId, uploadToken, uploadUrl, headers } = presign.body.data;
  const put = await fetch(uploadUrl, { method: 'PUT', headers, body: content });
  if (!put.ok) throw new Error(`storage PUT failed: ${put.status} ${await put.text()}`);
  const confirm = await request(app).post('/api/v1/uploads/confirm').send({ uploadId, uploadToken });
  return { uploadId: uploadId as string, uploadToken: uploadToken as string, confirm };
}

export function orderBody(files: { uploadId: string; uploadToken: string }[], overrides: Record<string, unknown> = {}) {
  return {
    client: { name: 'Alex', email: 'alex@example.com', phone: '+37360000000' },
    items: [{ materialId: 'pla', color: 'black', quantity: 3, printQuality: 'HIGH' }],
    files,
    comment: 'Please print this model as soon as possible.',
    ...overrides,
  };
}

export async function createOrder(overrides: Record<string, unknown> = {}, key: string = randomUUID()) {
  const file = await uploadFile();
  const res = await request(getApp())
    .post('/api/v1/orders')
    .set('Idempotency-Key', key)
    .send(orderBody([{ uploadId: file.uploadId, uploadToken: file.uploadToken }], overrides));
  if (res.status !== 201) throw new Error(`create order failed: ${res.status} ${JSON.stringify(res.body)}`);
  const order = await prisma.order.findUniqueOrThrow({ where: { orderNumber: res.body.data.orderNumber } });
  return { res, order, file };
}
