import type { z } from 'zod';
import { prisma, Prisma, type Db, isUniqueViolation } from '../../database/prisma.js';
import { Errors } from '../../lib/errors.js';
import type { Actor } from '../../common/http/types.js';
import { audit } from '../audit/audit.service.js';
import { MaterialColors, type CreateMaterialBody, type UpdateMaterialBody } from './materials.schemas.js';
import type { Material } from '../../generated/prisma/client.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MaterialColor = z.infer<typeof MaterialColors>[number];

export function parseColors(value: Prisma.JsonValue): MaterialColor[] {
  const parsed = MaterialColors.safeParse(value);
  return parsed.success ? parsed.data : [];
}

export function toPublicMaterial(m: Material) {
  return {
    id: m.id,
    slug: m.slug,
    name: m.name,
    description: m.description,
    pricePerGram: m.pricePerGram.toFixed(4),
    available: m.available && !m.archivedAt,
    colors: parseColors(m.colors).filter((c) => c.available),
  };
}

export function toAdminMaterial(m: Material & { _count?: { orderItems: number } }) {
  return {
    ...toPublicMaterial(m),
    available: m.available,
    colors: parseColors(m.colors),
    sortOrder: m.sortOrder,
    archivedAt: m.archivedAt,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
    orderItemCount: m._count?.orderItems ?? 0,
  };
}

export async function findMaterial(idOrSlug: string, db: Db = prisma): Promise<Material | null> {
  return UUID_RE.test(idOrSlug)
    ? db.material.findUnique({ where: { id: idOrSlug } })
    : db.material.findUnique({ where: { slug: idOrSlug.toLowerCase() } });
}

export async function listPublicMaterials() {
  const rows = await prisma.material.findMany({
    where: { archivedAt: null, available: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  });
  return rows.map(toPublicMaterial);
}

export async function getPublicMaterial(idOrSlug: string) {
  const m = await findMaterial(idOrSlug);
  if (!m || m.archivedAt) throw Errors.notFound('MATERIAL_NOT_FOUND', 'Material not found');
  return toPublicMaterial(m);
}

export async function listAdminMaterials(includeArchived: boolean) {
  const rows = await prisma.material.findMany({
    where: includeArchived ? {} : { archivedAt: null },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    include: { _count: { select: { orderItems: true } } },
  });
  return rows.map(toAdminMaterial);
}

export async function createMaterial(body: z.output<typeof CreateMaterialBody>, actor: Actor) {
  try {
    return await prisma.$transaction(async (tx) => {
      const m = await tx.material.create({
        data: {
          slug: body.slug,
          name: body.name,
          description: body.description ?? null,
          pricePerGram: body.pricePerGram,
          available: body.available,
          colors: body.colors as Prisma.InputJsonValue,
          sortOrder: body.sortOrder,
        },
      });
      await audit(actor, { action: 'material.create', entityType: 'material', entityId: m.id, metadata: { slug: m.slug } }, tx);
      return toAdminMaterial(m);
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw Errors.conflict('MATERIAL_SLUG_TAKEN', 'A material with this slug already exists');
    throw err;
  }
}

export async function updateMaterial(id: string, body: z.output<typeof UpdateMaterialBody>, actor: Actor) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.material.findUnique({ where: { id } });
    if (!existing) throw Errors.notFound('MATERIAL_NOT_FOUND', 'Material not found');
    // Price changes only affect future estimates: order items keep their own snapshots.
    const m = await tx.material.update({
      where: { id },
      data: {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.pricePerGram !== undefined ? { pricePerGram: body.pricePerGram } : {}),
        ...(body.available !== undefined ? { available: body.available } : {}),
        ...(body.colors !== undefined ? { colors: body.colors as Prisma.InputJsonValue } : {}),
        ...(body.sortOrder !== undefined ? { sortOrder: body.sortOrder } : {}),
      },
      include: { _count: { select: { orderItems: true } } },
    });
    await audit(actor, { action: 'material.update', entityType: 'material', entityId: id, metadata: { fields: Object.keys(body) } }, tx);
    return toAdminMaterial(m);
  });
}

/**
 * Materials referenced by existing orders are archived (hidden from the catalog) instead
 * of deleted, so historical orders keep a valid reference. Unused materials are removed.
 */
export async function deleteMaterial(id: string, actor: Actor): Promise<{ deleted: boolean; archived: boolean }> {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.material.findUnique({ where: { id }, include: { _count: { select: { orderItems: true } } } });
    if (!existing) throw Errors.notFound('MATERIAL_NOT_FOUND', 'Material not found');
    if (existing._count.orderItems > 0) {
      await tx.material.update({ where: { id }, data: { archivedAt: existing.archivedAt ?? new Date(), available: false } });
      await audit(actor, { action: 'material.archive', entityType: 'material', entityId: id }, tx);
      return { deleted: false, archived: true };
    }
    await tx.material.delete({ where: { id } });
    await audit(actor, { action: 'material.delete', entityType: 'material', entityId: id, metadata: { slug: existing.slug } }, tx);
    return { deleted: true, archived: false };
  });
}

export async function restoreMaterial(id: string, actor: Actor) {
  return prisma.$transaction(async (tx) => {
    const m = await tx.material.update({ where: { id }, data: { archivedAt: null }, include: { _count: { select: { orderItems: true } } } });
    await audit(actor, { action: 'material.restore', entityType: 'material', entityId: id }, tx);
    return toAdminMaterial(m);
  });
}
