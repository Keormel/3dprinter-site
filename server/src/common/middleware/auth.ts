import type { RequestHandler } from 'express';
import { prisma } from '../../database/prisma.js';
import { AppError, Errors } from '../../lib/errors.js';
import { verifyAccessToken } from '../../modules/auth/tokens.js';
import { hasPermission, type Permission } from '../auth/permissions.js';

/**
 * Verifies the Bearer access token and loads the admin on every request, so that
 * deactivation and role changes take effect immediately (not only when the JWT expires).
 */
export const requireAuth: RequestHandler = async (req, _res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) throw Errors.unauthorized();
  const claims = verifyAccessToken(header.slice(7).trim());

  const admin = await prisma.admin.findUnique({
    where: { id: claims.sub },
    select: { id: true, email: true, name: true, role: true, isActive: true },
  });
  if (!admin) throw Errors.unauthorized('Account not found', 'INVALID_TOKEN');
  if (!admin.isActive) throw new AppError(403, 'ACCOUNT_DISABLED', 'This account has been disabled');

  req.admin = { id: admin.id, email: admin.email, name: admin.name, role: admin.role };
  next();
};

/** Must be used after requireAuth. */
export function requirePermission(...permissions: Permission[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.admin) throw Errors.unauthorized();
    const missing = permissions.filter((p) => !hasPermission(req.admin!.role, p));
    if (missing.length > 0) throw Errors.forbidden();
    next();
  };
}
