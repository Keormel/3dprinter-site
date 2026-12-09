import { Router } from 'express';
import { prisma } from '../../database/prisma.js';
import { redis } from '../../lib/redis.js';
import { storageConfigured, telegramConfigured } from '../../config/env.js';
import { getStorage } from '../uploads/storage.js';
import { doc } from '../../openapi/registry.js';
import { z } from '../../openapi/zod.js';

const startedAt = Date.now();

async function check(fn: () => Promise<unknown>, timeoutMs = 2000): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const t0 = Date.now();
  try {
    await Promise.race([fn(), new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs))]);
    return { ok: true, latencyMs: Date.now() - t0 };
  } catch (err) {
    return { ok: false, latencyMs: Date.now() - t0, error: (err as Error).name === 'Error' ? (err as Error).message : (err as Error).name };
  }
}

doc({ method: 'get', path: '/health', tag: 'Health', auth: 'public', summary: 'Liveness probe', description: 'The process is up. No dependency checks.', response: z.object({ status: z.literal('ok'), uptimeSeconds: z.number() }) });
doc({
  method: 'get', path: '/ready', tag: 'Health', auth: 'public', summary: 'Readiness probe',
  description: 'Checks PostgreSQL, Redis and object storage. Returns 503 when a critical dependency is down.',
  response: z.object({ status: z.enum(['ready', 'not_ready']), checks: z.record(z.string(), z.unknown()) }), errors: [503],
});

export function healthRouter(): Router {
  const router = Router();
  router.get('/health', (_req, res) => {
    res.json({ success: true, data: { status: 'ok', uptimeSeconds: Math.round((Date.now() - startedAt) / 1000) } });
  });
  router.get('/ready', async (_req, res) => {
    const [database, cache, storage] = await Promise.all([
      check(() => prisma.$queryRaw`SELECT 1`),
      check(() => redis().ping()),
      storageConfigured ? check(() => getStorage().ping()) : Promise.resolve({ ok: false, latencyMs: 0, error: 'not configured' }),
    ]);
    const ready = database.ok && cache.ok && (storage.ok || !storageConfigured);
    res.status(ready ? 200 : 503).json({
      success: ready,
      data: {
        status: ready ? 'ready' : 'not_ready',
        checks: { database, redis: cache, storage, telegram: { configured: telegramConfigured } },
      },
    });
  });
  return router;
}
