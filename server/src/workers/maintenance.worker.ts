import { Queue, Worker, type Job } from 'bullmq';
import { prisma, Prisma } from '../database/prisma.js';
import { logger } from '../lib/logger.js';
import { reportError } from '../lib/error-reporter.js';
import { bullConnection, MAINTENANCE_QUEUE } from '../modules/notifications/queue.js';
import { sweepPendingNotifications } from '../modules/notifications/notifications.service.js';
import { cleanupStaleUploads } from '../modules/uploads/uploads.service.js';
import { storageConfigured } from '../config/env.js';
import { deleteExpiredSessions } from '../modules/telegram-commerce/session.service.js';

/** Periodic jobs. Schedulers are idempotent (upsert), so every worker start is safe. */
export async function scheduleMaintenance(queue: Queue): Promise<void> {
  await queue.upsertJobScheduler('outbox-sweep', { every: 60_000 }, { name: 'outbox-sweep' });
  await queue.upsertJobScheduler('cleanup', { every: 60 * 60_000 }, { name: 'cleanup' });
}

export async function runCleanup(): Promise<Record<string, number>> {
  const now = new Date();
  const uploads = storageConfigured ? await cleanupStaleUploads() : { deleted: 0, failed: 0 };
  const idempotency = await prisma.idempotencyKey.deleteMany({ where: { expiresAt: { lt: now } } });
  const tokens = await prisma.refreshToken.deleteMany({
    where: {
      OR: [
        { expiresAt: { lt: now } },
        { revokedAt: { lt: new Date(now.getTime() - 7 * 86_400_000) } },
      ],
    },
  });
  const telegramSessions = await deleteExpiredSessions();
  const jobRuns = await prisma.jobRun.deleteMany({ where: { startedAt: { lt: new Date(now.getTime() - 30 * 86_400_000) } } });
  return {
    uploadsDeleted: uploads.deleted,
    uploadsFailed: uploads.failed,
    idempotencyKeysDeleted: idempotency.count,
    refreshTokensDeleted: tokens.count,
    jobRunsDeleted: jobRuns.count,
    telegramSessionsDeleted: telegramSessions,
  };
}

async function recorded<T extends Record<string, unknown>>(name: string, fn: () => Promise<T>): Promise<T> {
  const run = await prisma.jobRun.create({ data: { name } });
  try {
    const result = await fn();
    await prisma.jobRun.update({ where: { id: run.id }, data: { status: 'SUCCEEDED', finishedAt: new Date(), result: result as Prisma.InputJsonValue } });
    return result;
  } catch (err) {
    await prisma.jobRun.update({ where: { id: run.id }, data: { status: 'FAILED', finishedAt: new Date(), error: String((err as Error).message).slice(0, 2000) } });
    throw err;
  }
}

export async function processMaintenanceJob(job: Job): Promise<unknown> {
  switch (job.name) {
    case 'outbox-sweep': {
      const requeued = await sweepPendingNotifications();
      if (requeued > 0) logger.info({ requeued }, 'Outbox sweep re-enqueued notifications');
      return { requeued };
    }
    case 'cleanup': {
      const result = await recorded('cleanup', runCleanup);
      logger.info({ result }, 'Cleanup finished');
      return result;
    }
    default:
      logger.warn({ name: job.name }, 'Unknown maintenance job');
      return null;
  }
}

export function startMaintenanceWorker(): { worker: Worker; queue: Queue } {
  const queue = new Queue(MAINTENANCE_QUEUE, { connection: bullConnection() });
  const worker = new Worker(MAINTENANCE_QUEUE, processMaintenanceJob, { connection: bullConnection(), concurrency: 1 });
  worker.on('failed', (job, err) => reportError(err, { where: 'maintenance', job: job?.name }));
  worker.on('error', (err) => reportError(err, { where: 'maintenance-worker' }));
  return { worker, queue };
}
