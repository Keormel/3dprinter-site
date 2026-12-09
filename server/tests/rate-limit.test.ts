import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { redis } from '../src/lib/redis.js';
import { rateLimits } from '../src/common/middleware/rate-limit.js';

describe('Redis-backed rate limiting', () => {
  beforeAll(async () => {
    env.RATE_LIMIT_ENABLED = true;
    await redis().flushdb();
  });
  afterAll(() => {
    env.RATE_LIMIT_ENABLED = false;
  });

  it('limits login attempts per IP and returns the error envelope', async () => {
    const app = express();
    app.post('/login', rateLimits.login(), (_req, res) => res.json({ ok: true }));
    for (let i = 0; i < 20; i++) expect((await request(app).post('/login')).status).toBe(200);
    const blocked = await request(app).post('/login');
    expect(blocked.status).toBe(429);
    expect(blocked.body).toMatchObject({ success: false, error: { code: 'RATE_LIMITED' } });
    expect(blocked.headers['ratelimit-policy']).toBeDefined();
    expect(await redis().keys('rl:login:*')).not.toHaveLength(0);
  });
});
