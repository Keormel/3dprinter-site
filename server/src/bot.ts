import './bootstrap/service-bot.js';
import { env, telegramAdminIds, telegramConfigured } from './config/env.js';
import { logger } from './lib/logger.js';
import { installProcessHandlers } from './lib/error-reporter.js';
import { prisma } from './database/prisma.js';
import { closeSharedRedis, redis } from './lib/redis.js';
import { BOT_COMMANDS, createBot } from './modules/telegram/bot.js';
import { RedisBotStateStore } from './modules/telegram/state-store.js';

/**
 * Telegram bot process (long polling). Independent from the API: restarting one
 * does not affect the other. Run exactly ONE instance per bot token.
 */
installProcessHandlers('bot');

if (!telegramConfigured) {
  logger.error('TELEGRAM_BOT_TOKEN is not set — the bot cannot start. Set it in the environment and restart.');
  // Exit cleanly but slowly so a process manager does not hot-loop.
  setTimeout(() => process.exit(0), 60_000);
} else {
  if (telegramAdminIds.length === 0) logger.warn('TELEGRAM_ADMIN_IDS is empty — nobody is allowed to use the bot');

  const bot = createBot(env.TELEGRAM_BOT_TOKEN!, { adminIds: telegramAdminIds, state: new RedisBotStateStore(redis()) });

  await bot.api.setMyCommands(BOT_COMMANDS).catch((err) => logger.warn({ err: { message: err.message } }, 'setMyCommands failed'));

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'Bot shutting down');
    setTimeout(() => process.exit(1), 10_000).unref();
    await bot.stop();
    await closeSharedRedis();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  // grammY retries polling on network errors internally; fatal errors crash the
  // process and Docker/PM2 restarts it.
  await bot.start({
    allowed_updates: ['message', 'callback_query'],
    onStart: (info) => logger.info({ username: info.username, admins: telegramAdminIds.length }, 'Telegram bot started (long polling)'),
  });
}
