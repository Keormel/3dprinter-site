import { logger } from './logger.js';

/**
 * Central error tracking hook. Every unexpected error flows through here with context,
 * logged at "error" level with a stable fingerprint so log-based alerting can group them.
 * To forward errors to an external tracker (Sentry, GlitchTip …), add the call here.
 */
export function reportError(err: unknown, context: Record<string, unknown> = {}): void {
  const e = err instanceof Error ? err : new Error(String(err));
  const fingerprint = `${e.name}:${e.message}`.slice(0, 200);
  logger.error({ err: e, fingerprint, ...context }, 'Unhandled error');
}

export function installProcessHandlers(service: string): void {
  process.on('unhandledRejection', (reason) => reportError(reason, { service, kind: 'unhandledRejection' }));
  process.on('uncaughtException', (err) => {
    reportError(err, { service, kind: 'uncaughtException' });
    // State may be corrupted: exit and let Docker/PM2 restart the process.
    setTimeout(() => process.exit(1), 200).unref();
  });
}
