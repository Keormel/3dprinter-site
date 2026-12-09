import { Redis, type RedisOptions } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from './logger.js';

/**
 * Factory for Redis connections. BullMQ requires maxRetriesPerRequest=null on its
 * connections; regular commands fail fast instead so a Redis outage never hangs requests.
 */
export function createRedis(name: string, opts: RedisOptions = {}): Redis {
  const client = new Redis(env.REDIS_URL, {
    connectionName: `printshop:${name}`,
    maxRetriesPerRequest: 2,
    enableOfflineQueue: true,
    lazyConnect: false,
    ...opts,
  });
  client.on('error', (err) => logger.warn({ err: { message: err.message }, redis: name }, 'Redis connection error'));
  return client;
}

let shared: Redis | undefined;

/** Shared connection for rate limiting, locks and short-lived state. */
export function redis(): Redis {
  shared ??= createRedis('shared');
  return shared;
}

export async function closeSharedRedis(): Promise<void> {
  if (shared) {
    await shared.quit().catch(() => undefined);
    shared = undefined;
  }
}
