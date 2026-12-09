import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/database/prisma.js';
import { ADMINS, getApp, login, PASSWORD, resetDatabase } from './helpers.js';

const app = getApp();
const CSRF = { 'X-Requested-With': 'XMLHttpRequest' };

beforeEach(resetDatabase);

describe('admin login', () => {
  it('returns an access token and an HttpOnly refresh cookie', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: 'SUPER@test.local ', password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toMatch(/^ey/);
    expect(res.body.data.admin).toMatchObject({ email: ADMINS.super, role: 'SUPER_ADMIN' });
    expect(res.body.data.admin.passwordHash).toBeUndefined();
    const cookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('ps_refresh='))!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
    expect(cookie).toMatch(/SameSite=Lax/);
    const admin = await prisma.admin.findUniqueOrThrow({ where: { email: ADMINS.super } });
    expect(admin.lastLoginAt).not.toBeNull();
    expect(await prisma.auditLog.count({ where: { action: 'auth.login' } })).toBe(1);
  });

  it('rejects wrong password and unknown e-mail with the same error', async () => {
    const wrong = await request(app).post('/api/v1/auth/login').send({ email: ADMINS.super, password: 'nope-nope-nope' });
    const unknown = await request(app).post('/api/v1/auth/login').send({ email: 'ghost@test.local', password: 'nope-nope-nope' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(unknown.body.error).toMatchObject({ code: 'INVALID_CREDENTIALS', message: wrong.body.error.message });
  });

  it('locks the account after 5 failed attempts (brute-force protection)', async () => {
    for (let i = 0; i < 5; i++) {
      const r = await request(app).post('/api/v1/auth/login').send({ email: ADMINS.admin, password: 'wrong-password' });
      expect(r.status).toBe(401);
    }
    const locked = await request(app).post('/api/v1/auth/login').send({ email: ADMINS.admin, password: PASSWORD });
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('TOO_MANY_LOGIN_ATTEMPTS');
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
    // Other accounts are not affected.
    expect((await request(app).post('/api/v1/auth/login').send({ email: ADMINS.super, password: PASSWORD })).status).toBe(200);
  });

  it('rejects disabled accounts', async () => {
    await prisma.admin.update({ where: { email: ADMINS.manager }, data: { isActive: false } });
    const res = await request(app).post('/api/v1/auth/login').send({ email: ADMINS.manager, password: PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_DISABLED');
  });

  it('validates input and rejects unknown fields', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: 'not-an-email', password: 'x', role: 'SUPER_ADMIN' });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });
  });
});

describe('access token', () => {
  it('GET /auth/me works with a valid token and fails without', async () => {
    const { token } = await login(ADMINS.manager);
    const me = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`);
    expect(me.status).toBe(200);
    expect(me.body.data).toMatchObject({ email: ADMINS.manager, role: 'MANAGER' });
    expect(me.body.data.permissions).toContain('orders:read');
    expect(me.body.data.permissions).not.toContain('orders:delete');

    expect((await request(app).get('/api/v1/auth/me')).status).toBe(401);
    const forged = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token.slice(0, -4)}abcd`);
    expect(forged.status).toBe(401);
    expect(forged.body.error.code).toBe('INVALID_TOKEN');
  });

  it('a deactivated admin is locked out immediately, even with a valid token', async () => {
    const { token } = await login(ADMINS.admin);
    await prisma.admin.update({ where: { email: ADMINS.admin }, data: { isActive: false } });
    const res = await request(app).get('/api/v1/admin/orders').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_DISABLED');
  });
});

describe('refresh token rotation', () => {
  it('rotates: each refresh returns a new token and invalidates the old one', async () => {
    const { cookie } = await login(ADMINS.super);
    const r1 = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie).set(CSRF);
    expect(r1.status).toBe(200);
    expect(r1.body.data.accessToken).toBeTruthy();
    const cookie2 = ([] as string[]).concat(r1.headers['set-cookie'] ?? []).find((c) => c.startsWith('ps_refresh='))!.split(';')[0]!;
    expect(cookie2).not.toBe(cookie);

    const r2 = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie2).set(CSRF);
    expect(r2.status).toBe(200);
  });

  it('detects reuse of a rotated token and revokes the whole session', async () => {
    const { cookie } = await login(ADMINS.super);
    const r1 = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie).set(CSRF);
    const cookie2 = ([] as string[]).concat(r1.headers['set-cookie'] ?? []).find((c) => c.startsWith('ps_refresh='))!.split(';')[0]!;

    const replay = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie).set(CSRF);
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('REFRESH_TOKEN_REUSED');

    // The legitimately rotated token is revoked too (attacker and victim both logged out).
    const after = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie2).set(CSRF);
    expect(after.status).toBe(401);
    expect(await prisma.auditLog.count({ where: { action: 'auth.refresh_token_reuse_detected' } })).toBeGreaterThanOrEqual(1);
  });

  it('stores only hashes of refresh tokens', async () => {
    const { cookie } = await login(ADMINS.super);
    const raw = decodeURIComponent(cookie.split('=')[1]!);
    const rows = await prisma.refreshToken.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).not.toBe(raw);
    expect(rows[0]!.tokenHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('requires the CSRF header and an allowed Origin', async () => {
    const { cookie } = await login(ADMINS.super);
    const noHeader = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie);
    expect(noHeader.status).toBe(403);
    expect(noHeader.body.error.code).toBe('CSRF_HEADER_MISSING');
    const evil = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie).set(CSRF).set('Origin', 'https://evil.example');
    expect(evil.status).toBe(403);
    expect(evil.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
    const good = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie).set(CSRF).set('Origin', 'http://localhost:5173');
    expect(good.status).toBe(200);
  });

  it('fails without a cookie', async () => {
    const res = await request(app).post('/api/v1/auth/refresh').set(CSRF);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_REFRESH_TOKEN');
  });
});

describe('logout', () => {
  it('revokes the refresh token and clears the cookie', async () => {
    const { cookie } = await login(ADMINS.super);
    const out = await request(app).post('/api/v1/auth/logout').set('Cookie', cookie).set(CSRF);
    expect(out.status).toBe(204);
    expect(([] as string[]).concat(out.headers['set-cookie'] ?? []).join()).toMatch(/ps_refresh=;/);
    const res = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie).set(CSRF);
    expect(res.status).toBe(401);
  });
});

describe('CORS', () => {
  it('allows the configured frontend origin with credentials and refuses others', async () => {
    const ok = await request(app).options('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:5173').set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'x-requested-with');
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(ok.headers['access-control-allow-credentials']).toBe('true');

    const bad = await request(app).options('/api/v1/auth/refresh')
      .set('Origin', 'https://evil.example').set('Access-Control-Request-Method', 'POST');
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('sets security headers and hides stack traces / framework', async () => {
    const res = await request(app).get('/api/v1/nope');
    expect(res.status).toBe(404);
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-request-id']).toBeTruthy();
    expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
  });
});
