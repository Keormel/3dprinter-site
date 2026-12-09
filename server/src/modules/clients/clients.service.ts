import type { z } from 'zod';
import { prisma, Prisma, isUniqueViolation } from '../../database/prisma.js';
import { Errors } from '../../lib/errors.js';
import { moneyString } from '../../lib/money.js';
import type { Actor } from '../../common/http/types.js';
import { audit } from '../audit/audit.service.js';
import type { ClientListQuery, UpdateClientBody } from './clients.schemas.js';

async function statsFor(clientIds: string[]) {
  if (clientIds.length === 0) return new Map<string, { orderCount: number; totalPaid: string; lastOrderAt: Date | null }>();
  const [counts, paid] = await Promise.all([
    prisma.order.groupBy({
      by: ['clientId'],
      where: { clientId: { in: clientIds }, deletedAt: null },
      _count: { _all: true },
      _max: { createdAt: true },
    }),
    prisma.order.groupBy({
      by: ['clientId'],
      where: { clientId: { in: clientIds }, deletedAt: null, paymentStatus: 'PAID' },
      _sum: { finalPrice: true },
    }),
  ]);
  const paidMap = new Map(paid.map((p) => [p.clientId, p._sum.finalPrice]));
  return new Map(
    clientIds.map((id) => {
      const c = counts.find((x) => x.clientId === id);
      return [id, { orderCount: c?._count._all ?? 0, totalPaid: moneyString(paidMap.get(id) ?? 0)!, lastOrderAt: c?._max.createdAt ?? null }];
    }),
  );
}

export async function listClients(q: z.output<typeof ClientListQuery>) {
  const where: Prisma.ClientWhereInput = q.search
    ? {
        OR: [
          { name: { contains: q.search, mode: 'insensitive' } },
          { email: { contains: q.search, mode: 'insensitive' } },
          { phone: { contains: q.search } },
          { telegramUsername: { contains: q.search.replace(/^@/, ''), mode: 'insensitive' } },
        ],
      }
    : {};
  const [total, rows] = await Promise.all([
    prisma.client.count({ where }),
    prisma.client.findMany({ where, orderBy: { [q.sortBy]: q.sortOrder }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
  ]);
  const stats = await statsFor(rows.map((r) => r.id));
  return { total, items: rows.map((c) => ({ ...c, ...stats.get(c.id)! })) };
}

export async function getClient(id: string) {
  const client = await prisma.client.findUnique({ where: { id } });
  if (!client) throw Errors.notFound('CLIENT_NOT_FOUND', 'Client not found');
  const stats = await statsFor([id]);
  return { ...client, ...stats.get(id)! };
}

export async function updateClient(id: string, body: z.output<typeof UpdateClientBody>, actor: Actor) {
  try {
    const client = await prisma.$transaction(async (tx) => {
      const existing = await tx.client.findUnique({ where: { id } });
      if (!existing) throw Errors.notFound('CLIENT_NOT_FOUND', 'Client not found');
      const updated = await tx.client.update({
        where: { id },
        data: {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.email !== undefined ? { email: body.email.toLowerCase() } : {}),
          ...(body.phone !== undefined ? { phone: body.phone } : {}),
          ...(body.telegramUsername !== undefined ? { telegramUsername: body.telegramUsername } : {}),
        },
      });
      await audit(actor, { action: 'client.update', entityType: 'client', entityId: id, metadata: { fields: Object.keys(body) } }, tx);
      return updated;
    });
    return getClient(client.id);
  } catch (err) {
    if (isUniqueViolation(err)) throw Errors.conflict('CLIENT_EMAIL_TAKEN', 'Another client already uses this e-mail');
    throw err;
  }
}
