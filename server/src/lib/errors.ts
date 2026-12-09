/**
 * Application error with a stable machine-readable code.
 * Everything thrown to the HTTP layer is converted into:
 *   { success: false, error: { code, message, details?, requestId } }
 */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
    public readonly headers?: Record<string, string>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const Errors = {
  badRequest: (message = 'Bad request', details?: unknown) => new AppError(400, 'BAD_REQUEST', message, details),
  validation: (details: unknown) => new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', details),
  unauthorized: (message = 'Authentication required', code = 'UNAUTHORIZED') => new AppError(401, code, message),
  forbidden: (message = 'You do not have permission to perform this action') => new AppError(403, 'FORBIDDEN', message),
  notFound: (code: string, message: string) => new AppError(404, code, message),
  conflict: (code: string, message: string, details?: unknown) => new AppError(409, code, message, details),
  unprocessable: (code: string, message: string, details?: unknown) => new AppError(422, code, message, details),
  tooMany: (message = 'Too many requests, please try again later', retryAfterSec?: number) =>
    new AppError(429, 'RATE_LIMITED', message, undefined, retryAfterSec ? { 'Retry-After': String(retryAfterSec) } : undefined),
  unavailable: (code: string, message: string) => new AppError(503, code, message),
};
