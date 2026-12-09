import './bootstrap/service-worker.js';
import { Api } from 'grammy';
import type { Worker } from 'bullmq';
import { env, telegramAdminIds, telegramConfigured } from './config/env.js';
import { logger } from './lib/logger.js';
import { installProcessHandlers } from './lib/error-reporter.js';
import { prisma } from './database/prisma.js';
import { closeSharedRedis } from './lib/redis.js';
import { closeQueues } from './modules/notifications/queue.js';
import { startNotificationWorker } from './workers/notification.worker.js';
import { scheduleMaintenance, startMaintenanceWorker } from './workers/maintenance.worker.js';

/**
 * Background worker process: Telegram notification delivery (with retries) and
 * scheduled maintenance (outbox sweep, cleanup). Runs independently of API and bot.
 */
installProcessHandlers('worker');

const workers: Worker[] = [];

if (telegramConfigured) {
  workers.push(startNotificationWorker(new Api(env.TELEGRAM_BOT_TOKEN!)));
  logger.info({ admins: telegramAdminIds.length }, 'Notification worker started');
} else {
  logger.warn('TELEGRAM_BOT_TOKEN is not set — notification delivery is disabled');
}

const maintenance = startMaintenanceWorker();
workers.push(maintenance.worker);
await scheduleMaintenance(maintenance.queue);
logger.info('Maintenance worker started');

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, 'Worker shutting down');
  setTimeout(() => process.exit(1), 30_000).unref();
  // close() waits for active jobs to finish.
  await Promise.allSettled(workers.map((w) => w.close()));
  await maintenance.queue.close().catch(() => undefined);
  await closeQueues();
  await closeSharedRedis();
  await prisma.$disconnect();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
