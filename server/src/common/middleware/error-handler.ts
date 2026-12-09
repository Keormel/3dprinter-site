import type { ErrorRequestHandler, RequestHandler } from 'express';
import { Prisma } from '../../database/prisma.js';
import { AppError } from '../../lib/errors.js';
import { isProduction } from '../../config/env.js';
import { reportError } from '../../lib/error-reporter.js';

export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json({
    success: false,
    error: { code: 'ROUTE_NOT_FOUND', message: `Route ${req.method} ${req.path} not found`, requestId: req.id },
  });
};

/**
 * Single place that turns any thrown value into the public error envelope.
 * Internal details (stack traces, SQL, provider messages) never reach clients in production.
 */
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  let appError: AppError;

  if (err instanceof AppError) {
    appError = err;
  } else if (err?.type === 'entity.parse.failed') {
    appError = new AppError(400, 'INVALID_JSON', 'Request body is not valid JSON');
  } else if (err?.type === 'entity.too.large') {
    appError = new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
  } else if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') {
    appError = new AppError(404, 'NOT_FOUND', 'Resource not found');
  } else if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
    appError = new AppError(409, 'CONFLICT', 'Resource already exists');
  } else {
    reportError(err, { requestId: req.id, method: req.method, path: req.path });
    appError = new AppError(
      500,
      'INTERNAL_ERROR',
      isProduction ? 'Internal server error' : String((err as Error)?.message ?? err),
    );
  }

  if (appError.headers) res.set(appError.headers);
  if (appError.status >= 500 && err instanceof AppError) {
    req.log?.error({ code: appError.code }, appError.message);
  }

  res.status(appError.status).json({
    success: false,
    error: {
      code: appError.code,
      message: appError.message,
      ...(appError.details !== undefined ? { details: appError.details } : {}),
      requestId: req.id,
      ...(!isProduction && appError.status >= 500 && err instanceof Error ? { stack: err.stack } : {}),
    },
  });
};
