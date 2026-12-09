import type { Db } from '../../database/prisma.js';
import { prisma, Prisma } from '../../database/prisma.js';
import type { Actor } from '../../common/http/types.js';
import { logger } from '../../lib/logger.js';

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Records an administrative action. Inside a transaction pass `db` so the audit
 * entry commits atomically with the change. Never store secrets in metadata.
 */
export async function audit(actor: Actor, entry: AuditEntry, db: Db = prisma): Promise<void> {
  await db.auditLog.create({
    data: {
      adminId: actor.adminId ?? null,
      actorType: actor.type,
      actorLabel: actor.label,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      metadata: (entry.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
      ip: actor.ip ?? null,
    },
  });
  logger.info({ audit: { action: entry.action, entityType: entry.entityType, entityId: entry.entityId, actor: actor.type } }, 'audit');
}

/** Fire-and-forget variant for non-transactional events (login, downloads). */
export function auditAsync(actor: Actor, entry: AuditEntry): void {
  audit(actor, entry).catch((err) => logger.error({ err }, 'Failed to write audit log'));
}
