import type { z } from 'zod';
import { prisma, isUniqueViolation } from '../../database/prisma.js';
import { Errors } from '../../lib/errors.js';
import type { Actor } from '../../common/http/types.js';
import { audit } from '../audit/audit.service.js';
import { hashPassword } from '../auth/password.js';
import { revokeAllForAdmin, normalizeEmail } from '../auth/auth.service.js';
import { permissionsOf } from '../../common/auth/permissions.js';
import { publishAdminRevoked } from '../../websocket/events.js';
import type { CreateAdminBody, UpdateAdminBody } from './admins.schemas.js';
import type { Admin } from '../../generated/prisma/client.js';

export function toAdminView(a: Admin) {
  return {
    id: a.id,
    email: a.email,
    name: a.name,
    role: a.role,
    permissions: permissionsOf(a.role),
    isActive: a.isActive,
    telegramUserId: a.telegramUserId?.toString() ?? null,
    lastLoginAt: a.lastLoginAt,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  };
}

export async function listAdmins() {
  const rows = await prisma.admin.findMany({ orderBy: { createdAt: 'asc' } });
  return rows.map(toAdminView);
}

export async function createAdmin(body: z.output<typeof CreateAdminBody>, actor: Actor) {
  try {
    const passwordHash = await hashPassword(body.password);
    return await prisma.$transaction(async (tx) => {
      const a = await tx.admin.create({
        data: {
          email: normalizeEmail(body.email),
          name: body.name,
          role: body.role,
          passwordHash,
          telegramUserId: body.telegramUserId ? BigInt(body.telegramUserId) : null,
        },
      });
      await audit(actor, { action: 'admin.create', entityType: 'admin', entityId: a.id, metadata: { role: a.role } }, tx);
      return toAdminView(a);
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw Errors.conflict('ADMIN_EXISTS', 'An admin with this e-mail or Telegram ID already exists');
    throw err;
  }
}

export async function updateAdmin(id: string, body: z.output<typeof UpdateAdminBody>, actor: Actor) {
  if (id === actor.adminId && (body.isActive === false || (body.role && body.role !== 'SUPER_ADMIN'))) {
    throw Errors.unprocessable('CANNOT_DEMOTE_SELF', 'You cannot deactivate or demote your own account');
  }
  const passwordHash = body.password ? await hashPassword(body.password) : undefined;
  try {
    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.admin.findUnique({ where: { id } });
      if (!existing) throw Errors.notFound('ADMIN_NOT_FOUND', 'Admin not found');

      const losingSuper = existing.role === 'SUPER_ADMIN' && ((body.role && body.role !== 'SUPER_ADMIN') || body.isActive === false);
      if (losingSuper) {
        const supers = await tx.admin.count({ where: { role: 'SUPER_ADMIN', isActive: true } });
        if (supers <= 1) throw Errors.unprocessable('LAST_SUPER_ADMIN', 'At least one active SUPER_ADMIN must remain');
      }

      const a = await tx.admin.update({
        where: { id },
        data: {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.role !== undefined ? { role: body.role } : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
          ...(passwordHash ? { passwordHash } : {}),
          ...(body.telegramUserId !== undefined ? { telegramUserId: body.telegramUserId ? BigInt(body.telegramUserId) : null } : {}),
        },
      });
      await audit(
        actor,
        { action: 'admin.update', entityType: 'admin', entityId: id, metadata: { fields: Object.keys(body).filter((k) => k !== 'password'), passwordChanged: Boolean(body.password) } },
        tx,
      );
      return a;
    });
    // Deactivation, role change or password reset ends existing sessions.
    if (body.isActive === false || body.password || body.role) {
      await revokeAllForAdmin(id);
      await publishAdminRevoked(id);
    }
    return toAdminView(updated);
  } catch (err) {
    if (isUniqueViolation(err)) throw Errors.conflict('ADMIN_EXISTS', 'Telegram ID is already linked to another admin');
    throw err;
  }
}
