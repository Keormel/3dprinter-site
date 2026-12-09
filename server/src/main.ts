import './bootstrap/service-api.js';
import { createServer } from 'node:http';
import { env, allowedOrigins, storageConfigured, telegramConfigured } from './config/env.js';
import { logger } from './lib/logger.js';
import { installProcessHandlers } from './lib/error-reporter.js';
import { prisma } from './database/prisma.js';
import { closeSharedRedis } from './lib/redis.js';
import { closeQueues } from './modules/notifications/queue.js';
import { createApp } from './app.js';
import { attachSocketServer } from './websocket/socket.js';

installProcessHandlers('api');

const app = createApp();
const server = createServer(app);
const realtime = attachSocketServer(server);

server.keepAliveTimeout = 65_000; // longer than typical proxy idle timeouts
server.headersTimeout = 66_000;

server.listen(env.PORT, () => {
  logger.info(
    { port: env.PORT, env: env.NODE_ENV, origins: allowedOrigins, storage: storageConfigured, telegram: telegramConfigured },
    'API server listening',
  );
});

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, 'API shutting down');
  setTimeout(() => process.exit(1), 15_000).unref();
  await realtime.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await closeQueues();
  await closeSharedRedis();
  await prisma.$disconnect();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
