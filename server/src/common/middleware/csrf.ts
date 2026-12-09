import type { RequestHandler } from 'express';
import { allowedOrigins } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';

export const CSRF_HEADER = 'x-requested-with';

/**
 * CSRF protection for endpoints authenticated by the refresh-token cookie
 * (refresh / logout). Two independent checks:
 *  1. A custom header must be present. Browsers cannot send it cross-origin without a
 *     CORS preflight, and preflights only succeed for allow-listed origins.
 *  2. If the browser sends Origin, it must be allow-listed.
 * Combined with SameSite cookies this blocks cross-site request forgery.
 */
export const requireCsrfHeader: RequestHandler = (req, _res, next) => {
  if (!req.headers[CSRF_HEADER]) {
    throw new AppError(403, 'CSRF_HEADER_MISSING', `Missing ${CSRF_HEADER} header`);
  }
  const origin = req.headers.origin;
  if (origin && !allowedOrigins.includes(origin)) {
    throw new AppError(403, 'ORIGIN_NOT_ALLOWED', 'Request origin is not allowed');
  }
  next();
};
