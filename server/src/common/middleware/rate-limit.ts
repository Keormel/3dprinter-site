import { rateLimit, type Options } from 'express-rate-limit';
import { RedisStore, type RedisReply } from 'rate-limit-redis';
import type { RequestHandler } from 'express';
import { env } from '../../config/env.js';
import { redis } from '../../lib/redis.js';

/**
 * Redis-backed rate limiters (shared across processes and restarts). If Redis is
 * unavailable the limiter fails open rather than taking the API down.
 */
function limiter(name: string, windowMs: number, limit: number, extra: Partial<Options> = {}): RequestHandler {
  if (!env.RATE_LIMIT_ENABLED) return (_req, _res, next) => next();
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    passOnStoreError: true,
    store: new RedisStore({
      prefix: `rl:${name}:`,
      sendCommand: (command: string, ...args: string[]) => redis().call(command, ...args) as Promise<RedisReply>,
    }),
    handler: (req, res, _next, options) => {
      res.status(options.statusCode).json({
        success: false,
        error: { code: 'RATE_LIMITED', message: 'Too many requests, please try again later', requestId: req.id },
      });
    },
    ...extra,
  });
}

export const rateLimits = {
  /** Baseline for the whole API. */
  global: () => limiter('global', 15 * 60_000, 1000),
  login: () => limiter('login', 15 * 60_000, 20),
  refresh: () => limiter('refresh', 15 * 60_000, 120),
  createOrder: () => limiter('order-create', 60 * 60_000, 20),
  presign: () => limiter('presign', 60 * 60_000, 60),
  tracking: () => limiter('tracking', 60_000, 60),
  telegramAuth: () => limiter('telegram-auth', 60_000, 30),
  web3Auth: () => limiter('web3-auth', 10 * 60_000, 30),
};
