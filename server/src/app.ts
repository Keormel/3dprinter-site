import express, { Router } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { allowedOrigins, env } from './config/env.js';
import { requestLogger } from './common/middleware/request-context.js';
import { errorHandler, notFoundHandler } from './common/middleware/error-handler.js';
import { requireAuth } from './common/middleware/auth.js';
import { rateLimits } from './common/middleware/rate-limit.js';
import { CSRF_HEADER } from './common/middleware/csrf.js';
import { healthRouter } from './modules/health/health.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { publicMaterialsRouter, adminMaterialsRouter } from './modules/materials/materials.routes.js';
import { publicUploadsRouter, adminUploadsRouter } from './modules/uploads/uploads.routes.js';
import { publicOrdersRouter, adminOrdersRouter } from './modules/orders/orders.routes.js';
import { adminClientsRouter } from './modules/clients/clients.routes.js';
import { dashboardRouter } from './modules/analytics/analytics.routes.js';
import { settingsRouter } from './modules/settings/settings.routes.js';
import { adminsRouter, auditRouter } from './modules/admins/admins.routes.js';
import { notificationsRouter } from './modules/notifications/notifications.routes.js';
import { docsRouter } from './openapi/docs.routes.js';
import { telegramRouter } from './modules/telegram-commerce/telegram.routes.js';
import { web3Router } from './modules/web3/web3.routes.js';

export function createApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY);
  app.set('query parser', 'simple');

  app.use(requestLogger);
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(
    cors({
      // Only allow-listed frontend origins; requests without Origin (curl, server-to-server) pass through.
      origin: (origin, cb) => cb(null, !origin || allowedOrigins.includes(origin)),
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Request-Id', CSRF_HEADER],
      exposedHeaders: ['X-Request-Id', 'Idempotent-Replayed', 'RateLimit', 'RateLimit-Policy', 'Retry-After', 'Content-Disposition'],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: '200kb' }));
  app.use(cookieParser());

  app.use(healthRouter());
  const docs = docsRouter();
  if (docs) app.use('/api/docs', docs);

  const v1 = Router();
  v1.use(rateLimits.global());
  v1.use('/auth', authRouter());
  v1.use('/materials', publicMaterialsRouter());
  v1.use('/uploads', publicUploadsRouter());
  v1.use('/orders', publicOrdersRouter());
  v1.use('/telegram', telegramRouter());
  v1.use('/web3', web3Router());

  const admin = Router();
  admin.use(requireAuth);
  admin.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  admin.use('/dashboard', dashboardRouter());
  admin.use('/orders', adminOrdersRouter());
  admin.use('/clients', adminClientsRouter());
  admin.use('/materials', adminMaterialsRouter());
  admin.use('/uploads', adminUploadsRouter());
  admin.use('/settings', settingsRouter());
  admin.use('/notifications', notificationsRouter());
  admin.use('/admins', adminsRouter());
  admin.use('/audit-logs', auditRouter());
  v1.use('/admin', admin);

  app.use('/api/v1', v1);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
