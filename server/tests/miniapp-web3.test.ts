import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { createSiweMessage } from 'viem/siwe';
import { prisma } from '../src/database/prisma.js';
import { env } from '../src/config/env.js';
import { signInitData, verifyInitData } from '../src/modules/telegram-commerce/init-data.js';
import { getApp, resetDatabase, tokens, uploadFile } from './helpers.js';

const app = getApp();
beforeEach(resetDatabase);

const USER_A = { id: 700001, first_name: 'Ana', username: 'ana_prints', language_code: 'en' };
const USER_B = { id: 700002, first_name: 'Bob' };

/** Builds initData exactly like Telegram does (signed with the test bot token). */
function initData(user: object, options: { authDate?: number; token?: string; extra?: Record<string, string> } = {}): string {
  const params = new URLSearchParams({
    query_id: 'AAHdF6IQAAAAAN0XohDhrOrc',
    user: JSON.stringify(user),
    auth_date: String(options.authDate ?? Math.floor(Date.now() / 1000)),
    ...options.extra,
  });
  params.set('hash', signInitData(params, options.token ?? env.TELEGRAM_BOT_TOKEN!));
  return params.toString();
}

async function session(user: object = USER_A) {
  const res = await request(app).post('/api/v1/telegram/auth/verify').send({ initData: initData(user) });
  expect(res.status).toBe(200);
  return { token: res.body.data.token as string, auth: { Authorization: `Bearer ${res.body.data.token}` }, body: res.body.data };
}

describe('Telegram initData verification', () => {
  it('accepts genuine initData and returns a Mini App session', async () => {
    const s = await session();
    expect(s.body.user).toMatchObject({ telegramUserId: '700001', username: 'ana_prints', firstName: 'Ana', profileConfirmed: false });
    expect(s.body.user.contact).toEqual({ name: 'Ana', email: null, phone: null });
    expect(await prisma.telegramUser.count()).toBe(1);
    const me = await request(app).get('/api/v1/telegram/me').set(s.auth);
    expect(me.body.data.telegramUserId).toBe('700001');
  });

  it('rejects forged, tampered, expired and malformed initData', async () => {
    const verify = (data: string) => request(app).post('/api/v1/telegram/auth/verify').send({ initData: data });
    // Signed with another bot's token.
    expect((await verify(initData(USER_A, { token: '123:another-bot' }))).body.error.code).toBe('INVALID_INIT_DATA');
    // Tampered user id after signing.
    const tampered = new URLSearchParams(initData(USER_A));
    tampered.set('user', JSON.stringify({ ...USER_A, id: 1 }));
    expect((await verify(tampered.toString())).status).toBe(401);
    // Expired (older than TELEGRAM_INIT_DATA_MAX_AGE_SECONDS).
    expect((await verify(initData(USER_A, { authDate: Math.floor(Date.now() / 1000) - 7200 }))).body.error.message).toContain('expired');
    // No hash / garbage.
    expect((await verify('user=%7B%22id%22%3A1%7D&auth_date=1')).status).toBe(401);
    expect((await verify('')).status).toBe(400);
    // Bots cannot sign in.
    expect((await verify(initData({ ...USER_A, is_bot: true }))).status).toBe(401);
    expect(await prisma.telegramUser.count()).toBe(0);
  });

  it('verifies the reference algorithm directly (including extra fields)', () => {
    const data = initData(USER_A, { extra: { start_param: 'order', chat_type: 'sender' } });
    const v = verifyInitData(data, env.TELEGRAM_BOT_TOKEN!, { maxAgeSeconds: 60 });
    expect(v.user.id).toBe(700001);
    expect(v.startParam).toBe('order');
  });

  it('keeps Mini App and admin tokens apart', async () => {
    const s = await session();
    const t = await tokens();
    expect((await request(app).get('/api/v1/admin/orders').set(s.auth)).status).toBe(401);
    expect((await request(app).get('/api/v1/telegram/orders').set({ Authorization: `Bearer ${t.super}` })).status).toBe(401);
    expect((await request(app).get('/api/v1/telegram/orders')).status).toBe(401);
    expect((await request(app).post('/api/v1/web3/auth/nonce')).status).toBe(401);
  });
});

describe('Mini App orders', () => {
  it('creates an order through the shared pipeline and shows only own orders', async () => {
    const a = await session(USER_A);
    const b = await session(USER_B);
    const file = await uploadFile();
    const key = randomUUID();
    const body = {
      items: [{ materialId: 'pla', color: 'black', quantity: 2, printQuality: 'HIGH' }],
      files: [{ uploadId: file.uploadId, uploadToken: file.uploadToken }],
      comment: 'From the Mini App',
      contact: { name: 'Ana Ionescu', phone: '+37360123456' },
    };
    const created = await request(app).post('/api/v1/telegram/orders').set(a.auth).set('Idempotency-Key', key).send(body);
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ orderNumber: 1001, status: 'NEW', source: 'TELEGRAM_WEB3' });
    expect(JSON.stringify(created.body.data)).not.toMatch(/price|currency/i);

    const replay = await request(app).post('/api/v1/telegram/orders').set(a.auth).set('Idempotency-Key', key).send(body);
    expect(replay.status).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(await prisma.order.count()).toBe(1);

    // The same key from another user is a different scope: it never replays A's response.
    // (Here B even holds A's upload token, but the file is already attached to A's order.)
    const stolen = await request(app).post('/api/v1/telegram/orders').set(b.auth).set('Idempotency-Key', key).send(body);
    expect(stolen.status).toBe(409);
    expect(stolen.body.error.code).toBe('UPLOAD_ALREADY_ATTACHED');
    expect(stolen.headers['idempotent-replayed']).toBeUndefined();
    expect(await prisma.order.count()).toBe(1);

    const order = await prisma.order.findUniqueOrThrow({ where: { orderNumber: 1001 }, include: { client: true } });
    expect(order).toMatchObject({ source: 'TELEGRAM_WEB3', telegramUserId: 700001n });
    expect(order.client).toMatchObject({ name: 'Ana Ionescu', phone: '+37360123456' });

    const mine = await request(app).get('/api/v1/telegram/orders').set(a.auth);
    expect(mine.body.data.map((o: { orderNumber: number }) => o.orderNumber)).toEqual([1001]);
    expect(mine.body.data[0].timeline[0]).toMatchObject({ status: 'NEW', state: 'current' });
    expect((await request(app).get('/api/v1/telegram/orders').set(b.auth)).body.data).toHaveLength(0);

    expect((await request(app).get('/api/v1/telegram/orders/1001').set(a.auth)).body.data.orderNumber).toBe(1001);
    expect((await request(app).get(`/api/v1/telegram/orders/${order.id}`).set(a.auth)).status).toBe(200);
    expect((await request(app).get('/api/v1/telegram/orders/1001').set(b.auth)).status).toBe(404);
    expect((await request(app).get(`/api/v1/telegram/orders/${order.id}`).set(b.auth)).status).toBe(404);
  });

  it('validates the body (no price fields, at least one file)', async () => {
    const a = await session();
    const file = await uploadFile();
    const base = { items: [{ materialId: 'pla', color: 'black', quantity: 1 }], files: [{ uploadId: file.uploadId, uploadToken: file.uploadToken }] };
    const post = (body: object) => request(app).post('/api/v1/telegram/orders').set(a.auth).set('Idempotency-Key', randomUUID()).send(body);
    expect((await post({ ...base, price: '1.00' })).status).toBe(400);
    expect((await post({ ...base, files: [] })).status).toBe(400);
    expect((await post({ ...base, telegramUserId: 1 })).status).toBe(400);
    expect((await request(app).post('/api/v1/telegram/orders').set(a.auth).send(base)).status).toBe(400); // no Idempotency-Key
  });
});

// ───────────── SIWE ─────────────

async function nonceFor(auth: Record<string, string>) {
  const res = await request(app).post('/api/v1/web3/auth/nonce').set(auth);
  expect(res.status).toBe(200);
  return res.body.data as { nonce: string; domain: string; uri: string; statement: string; chainIds: number[] };
}

function siweMessage(n: Awaited<ReturnType<typeof nonceFor>>, address: `0x${string}`, overrides: Partial<Parameters<typeof createSiweMessage>[0]> = {}) {
  const now = new Date();
  return createSiweMessage({
    domain: n.domain,
    address,
    statement: n.statement,
    uri: n.uri,
    version: '1',
    chainId: 8453,
    nonce: n.nonce,
    issuedAt: now,
    expirationTime: new Date(now.getTime() + 5 * 60_000),
    ...overrides,
  });
}

describe('SIWE wallet linking', () => {
  it('links a wallet after verifying the signature; nonces are single-use', async () => {
    const a = await session();
    const account = privateKeyToAccount(generatePrivateKey());
    const n = await nonceFor(a.auth);
    expect(n).toMatchObject({ domain: 'miniapp.test.local', uri: 'https://miniapp.test.local', chainIds: [8453, 84532] });
    expect(n.statement).toContain('Telegram ID 700001');

    const message = siweMessage(n, account.address);
    const signature = await account.signMessage({ message });
    const res = await request(app).post('/api/v1/web3/auth/verify').set(a.auth).send({ message, signature });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ address: account.address, chainId: 8453, isVerified: true });

    // Replay of the same signed message: nonce already consumed.
    const replay = await request(app).post('/api/v1/web3/auth/verify').set(a.auth).send({ message, signature });
    expect(replay.status).toBe(401);
    expect(replay.body.error.message).toContain('already used');

    const wallet = await request(app).get('/api/v1/web3/wallet').set(a.auth);
    expect(wallet.body.data.address).toBe(account.address);
    expect(await prisma.auditLog.count({ where: { action: 'wallet.link' } })).toBe(1);

    // The admin side sees the verified wallet on the client.
    const t = await tokens();
    const clients = await request(app).get('/api/v1/admin/clients').set({ Authorization: `Bearer ${t.manager}` });
    expect(clients.body.data[0].wallet).toMatchObject({ address: account.address, chainId: 8453 });
  });

  it('rejects wrong domain, URI, chain, statement, expiry, signer and foreign nonces', async () => {
    const a = await session(USER_A);
    const b = await session(USER_B);
    const account = privateKeyToAccount(generatePrivateKey());
    const attacker = privateKeyToAccount(generatePrivateKey());
    const verify = async (auth: Record<string, string>, build: (n: Awaited<ReturnType<typeof nonceFor>>) => string, signer = account) => {
      const n = await nonceFor(auth === b.auth ? a.auth : auth); // for the foreign-nonce case the nonce comes from A
      const message = build(n);
      const signature = await signer.signMessage({ message });
      return request(app).post('/api/v1/web3/auth/verify').set(auth).send({ message, signature });
    };
    const cases: [string, Promise<request.Response>][] = [
      ['domain', verify(a.auth, (n) => siweMessage(n, account.address, { domain: 'evil.example' }))],
      ['uri', verify(a.auth, (n) => siweMessage(n, account.address, { uri: 'https://evil.example/' }))],
      ['chain', verify(a.auth, (n) => siweMessage(n, account.address, { chainId: 1 }))],
      ['statement', verify(a.auth, (n) => siweMessage(n, account.address, { statement: 'Something else' }))],
      ['expired', verify(a.auth, (n) => siweMessage(n, account.address, {
        issuedAt: new Date(Date.now() - 5 * 60_000), expirationTime: new Date(Date.now() - 60_000),
      }))],
      ['no expiry', verify(a.auth, (n) => siweMessage(n, account.address, { expirationTime: undefined }))],
      ['too long', verify(a.auth, (n) => siweMessage(n, account.address, { expirationTime: new Date(Date.now() + 24 * 3_600_000) }))],
      ['signer', verify(a.auth, (n) => siweMessage(n, account.address), attacker)],
      ['foreign nonce', verify(b.auth, (n) => siweMessage(n, account.address))],
      ['unknown nonce', verify(a.auth, (n) => siweMessage({ ...n, nonce: 'abcdefgh12345678' }, account.address))],
    ];
    for (const [name, pending] of cases) {
      const res = await pending;
      expect(res.status, name).toBe(401);
      expect(res.body.error.code, name).toBe('SIWE_INVALID');
    }
    expect((await request(app).post('/api/v1/web3/auth/verify').set(a.auth).send({ message: 'x'.repeat(60), signature: '0x00' })).status).toBe(401);
    expect(await prisma.wallet.count()).toBe(0);
  });

  it('one address belongs to one account; changing and disconnecting a wallet', async () => {
    const a = await session(USER_A);
    const b = await session(USER_B);
    const account = privateKeyToAccount(generatePrivateKey());
    const link = async (auth: Record<string, string>, acc = account) => {
      const n = await nonceFor(auth);
      const message = siweMessage(n, acc.address, { chainId: 84532 });
      return request(app).post('/api/v1/web3/auth/verify').set(auth).send({ message, signature: await acc.signMessage({ message }) });
    };
    expect((await link(a.auth)).status).toBe(200);
    const taken = await link(b.auth);
    expect(taken.status).toBe(409);
    expect(taken.body.error.code).toBe('WALLET_ALREADY_LINKED');

    const second = privateKeyToAccount(generatePrivateKey());
    const changed = await link(a.auth, second);
    expect(changed.body.data).toMatchObject({ address: second.address, chainId: 84532 });
    expect(await prisma.wallet.count()).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: 'wallet.change' } })).toBe(1);

    expect((await request(app).delete('/api/v1/web3/wallet').set(a.auth)).status).toBe(204);
    expect((await request(app).get('/api/v1/web3/wallet').set(a.auth)).body.data).toBeNull();
    // Now B may link the first address.
    expect((await link(b.auth)).status).toBe(200);
  });

  it('lists supported networks', async () => {
    const res = await request(app).get('/api/v1/web3/networks');
    expect(res.body.data).toEqual([
      { chainId: 8453, name: 'Base', testnet: false, nativeCurrency: 'ETH', explorerUrl: 'https://basescan.org' },
      { chainId: 84532, name: 'Base Sepolia', testnet: true, nativeCurrency: 'ETH', explorerUrl: 'https://sepolia.basescan.org' },
    ]);
  });
});
