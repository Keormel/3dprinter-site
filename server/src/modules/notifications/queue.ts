import { Queue } from 'bullmq';
import { createRedis } from '../../lib/redis.js';
import { logger } from '../../lib/logger.js';

export const NOTIFICATION_QUEUE = 'notifications';
export const MAINTENANCE_QUEUE = 'maintenance';

/** Retry policy: 10 attempts with exponential backoff starting at 5 s (≈ 85 min total). */
export const NOTIFICATION_JOB_OPTIONS = {
  attempts: 10,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { age: 7 * 24 * 3600, count: 5000 },
  removeOnFail: { age: 30 * 24 * 3600 },
} as const;

let queue: Queue | undefined;

export function bullConnection() {
  // BullMQ requires maxRetriesPerRequest: null for blocking commands.
  return createRedis('bullmq', { maxRetriesPerRequest: null });
}

export function notificationQueue(): Queue {
  queue ??= new Queue(NOTIFICATION_QUEUE, { connection: bullConnection() });
  return queue;
}

export async function closeQueues(): Promise<void> {
  await queue?.close();
  queue = undefined;
}

/**
 * Enqueues delivery of a notification. The notification id is the job id, so
 * enqueuing twice never creates two jobs. Finished jobs are replaced (manual retry).
 */
export async function enqueueNotification(notificationId: string, opts: { force?: boolean } = {}): Promise<boolean> {
  try {
    const q = notificationQueue();
    const existing = await q.getJob(notificationId);
    if (existing) {
      const state = await existing.getState();
      if (state === 'failed' || state === 'completed' || (opts.force && state !== 'active')) {
        await existing.remove();
      } else {
        return true; // already waiting / delayed / active
      }
    }
    await q.add('deliver', { notificationId }, { ...NOTIFICATION_JOB_OPTIONS, jobId: notificationId });
    return true;
  } catch (err) {
    // The outbox sweeper re-enqueues pending notifications, so this is not fatal.
    logger.warn({ err: { message: (err as Error).message }, notificationId }, 'Could not enqueue notification');
    return false;
  }
}
