import { prisma, Prisma } from '../../database/prisma.js';
import { moneyString, D } from '../../lib/money.js';
import { Errors } from '../../lib/errors.js';
import { getSettings } from '../settings/settings.service.js';
import { toOrderSummary } from '../orders/orders.admin.service.js';
import { ORDER_STATUSES } from '../orders/order-status.js';

export type Period = '7d' | '30d' | '90d' | '365d' | 'all';
type Granularity = 'day' | 'week' | 'month';

const PERIOD_DAYS: Record<Exclude<Period, 'all'>, number> = { '7d': 7, '30d': 30, '90d': 90, '365d': 365 };

export interface DashboardRange {
  from: Date | null;
  to: Date;
  granularity: Granularity;
}

export function resolveRange(input: { period?: Period; from?: string; to?: string }): DashboardRange {
  const to = input.to ? new Date(input.to) : new Date();
  let from: Date | null;
  if (input.from) from = new Date(input.from);
  else if (!input.period || input.period === 'all') from = input.period === 'all' ? null : new Date(to.getTime() - 30 * 86_400_000);
  else from = new Date(to.getTime() - PERIOD_DAYS[input.period] * 86_400_000);

  if (from && from >= to) throw Errors.badRequest('"from" must be before "to"');
  const days = from ? (to.getTime() - from.getTime()) / 86_400_000 : 9999;
  const granularity: Granularity = days <= 31 ? 'day' : days <= 180 ? 'week' : 'month';
  return { from, to, granularity };
}

function truncate(date: Date, g: Granularity): Date {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  if (g === 'week') d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); // ISO week (Monday), like date_trunc
  if (g === 'month') d.setUTCDate(1);
  return d;
}

function nextBucket(date: Date, g: Granularity): Date {
  const d = new Date(date);
  if (g === 'day') d.setUTCDate(d.getUTCDate() + 1);
  else if (g === 'week') d.setUTCDate(d.getUTCDate() + 7);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  return d;
}

export async function getDashboard(input: { period?: Period; from?: string; to?: string }) {
  const range = resolveRange(input);
  const created: Prisma.DateTimeFilter = { lte: range.to, ...(range.from ? { gte: range.from } : {}) };
  const inPeriod: Prisma.OrderWhereInput = { deletedAt: null, createdAt: created };
  const fromSql = range.from ?? new Date(0);

  const [
    totalOrders, newOrders, inProduction, completed, cancelled, revenue, pending, byStatus, recent, revenueRows, materials, settings,
  ] = await Promise.all([
    prisma.order.count({ where: inPeriod }),
    prisma.order.count({ where: { deletedAt: null, status: 'NEW' } }),
    prisma.order.count({ where: { deletedAt: null, status: 'IN_PRODUCTION' } }),
    prisma.order.count({ where: { ...inPeriod, status: { in: ['COMPLETED', 'SHIPPED'] } } }),
    prisma.order.count({ where: { ...inPeriod, status: 'CANCELLED' } }),
    prisma.order.aggregate({ where: { ...inPeriod, paymentStatus: 'PAID' }, _sum: { finalPrice: true }, _count: { _all: true } }),
    prisma.order.aggregate({ where: { deletedAt: null, status: 'AWAITING_PAYMENT' }, _sum: { finalPrice: true }, _count: { _all: true } }),
    prisma.order.groupBy({ by: ['status'], where: inPeriod, _count: { _all: true } }),
    prisma.order.findMany({
      where: { deletedAt: null },
      orderBy: { createdAt: 'desc' },
      take: 10,
      include: {
        client: { select: { id: true, name: true, email: true, phone: true } },
        items: { select: { materialNameSnapshot: true, quantity: true } },
        _count: { select: { files: true } },
      },
    }),
    prisma.$queryRaw<{ bucket: Date; revenue: Prisma.Decimal | null; orders: number }[]>`
      SELECT date_trunc(${range.granularity}::text, o."createdAt") AS bucket,
             SUM(CASE WHEN o."paymentStatus" = 'PAID' THEN o."finalPrice" ELSE 0 END) AS revenue,
             COUNT(*)::int AS orders
      FROM orders o
      WHERE o."deletedAt" IS NULL AND o."createdAt" >= ${fromSql} AND o."createdAt" <= ${range.to}
      GROUP BY 1 ORDER BY 1`,
    prisma.$queryRaw<{ materialId: string; name: string; orders: number; quantity: number }[]>`
      SELECT i."materialId" AS "materialId", MAX(i."materialNameSnapshot") AS name,
             COUNT(DISTINCT i."orderId")::int AS orders, SUM(i.quantity)::int AS quantity
      FROM order_items i JOIN orders o ON o.id = i."orderId"
      WHERE o."deletedAt" IS NULL AND o."createdAt" >= ${fromSql} AND o."createdAt" <= ${range.to}
      GROUP BY i."materialId" ORDER BY quantity DESC, orders DESC LIMIT 10`,
    getSettings(),
  ]);

  // Fill gaps so charts get a continuous series.
  const series: { period: string; revenue: string; orders: number }[] = [];
  const rowMap = new Map(revenueRows.map((r) => [new Date(r.bucket).toISOString(), r]));
  const seriesStart = range.from ?? (revenueRows[0] ? new Date(revenueRows[0].bucket) : range.to);
  let cursor = truncate(seriesStart, range.granularity);
  for (let i = 0; cursor <= range.to && i < 400; i++, cursor = nextBucket(cursor, range.granularity)) {
    const row = rowMap.get(cursor.toISOString());
    series.push({ period: cursor.toISOString().slice(0, 10), revenue: moneyString(row?.revenue ?? 0)!, orders: row?.orders ?? 0 });
  }

  const totalRevenue = new D(revenue._sum.finalPrice?.toString() ?? 0);
  const paidCount = revenue._count._all;

  return {
    range: { from: range.from, to: range.to, granularity: range.granularity },
    currency: settings.business.currency,
    totals: {
      totalOrders,
      newOrders,
      ordersInProduction: inProduction,
      completedOrders: completed,
      cancelledOrders: cancelled,
      totalRevenue: moneyString(totalRevenue)!,
      paidOrders: paidCount,
      averageOrderValue: moneyString(paidCount ? totalRevenue.dividedBy(paidCount) : 0)!,
      pendingPayments: { count: pending._count._all, amount: moneyString(pending._sum.finalPrice ?? 0)! },
    },
    ordersByStatus: ORDER_STATUSES.map((status) => ({
      status,
      count: byStatus.find((b) => b.status === status)?._count._all ?? 0,
    })),
    revenueByPeriod: series,
    popularMaterials: materials,
    recentOrders: recent.map(toOrderSummary),
  };
}
