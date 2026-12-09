import { Worker, UnrecoverableError, type Job } from 'bullmq';
import { logger } from '../lib/logger.js';
import { reportError } from '../lib/error-reporter.js';
import {
  deliverNotification, markNotificationFailed, PermanentDeliveryError, RetryLaterError, type TelegramSender,
} from '../modules/notifications/notifications.service.js';
import { bullConnection, exponentialBackoff, NOTIFICATION_QUEUE } from '../modules/notifications/queue.js';

/** Backoff strategy: honours Telegram's retry_after, otherwise exponential with a cap. */
export function backoffStrategy(attemptsMade: number, _type?: string, err?: Error): number {
  if (err instanceof RetryLaterError) return err.retryAfterMs;
  return exponentialBackoff(attemptsMade);
}

export async function processNotificationJob(job: Job<{ notificationId: string }>, sender: TelegramSender): Promise<string> {
  try {
    const outcome = await deliverNotification(job.data.notificationId, sender);
    logger.info({ notificationId: job.data.notificationId, outcome, attempt: job.attemptsMade + 1 }, 'Notification processed');
    return outcome;
  } catch (err) {
    if (err instanceof PermanentDeliveryError) throw new UnrecoverableError(err.message);
    throw err;
  }
}

export function startNotificationWorker(
  sender: TelegramSender,
  options: { concurrency?: number; backoff?: typeof backoffStrategy } = {},
): Worker {
  const worker = new Worker<{ notificationId: string }>(NOTIFICATION_QUEUE, (job) => processNotificationJob(job, sender), {
    connection: bullConnection(),
    concurrency: options.concurrency ?? 5,
    settings: { backoffStrategy: options.backoff ?? backoffStrategy },
  });

  worker.on('failed', async (job, err) => {
    if (!job) return;
    const exhausted = err instanceof UnrecoverableError || job.attemptsMade >= (job.opts.attempts ?? 1);
    logger.warn({ notificationId: job.data.notificationId, attempt: job.attemptsMade, exhausted, error: err.message }, 'Notification attempt failed');
    if (exhausted) {
      await markNotificationFailed(job.data.notificationId, err.message).catch((e) => reportError(e, { where: 'markNotificationFailed' }));
    }
  });
  worker.on('error', (err) => reportError(err, { where: 'notification-worker' }));
  return worker;
}
