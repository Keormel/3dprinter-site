import { Router } from 'express';
import { ok, parse } from '../../common/http/respond.js';
import { requirePermission } from '../../common/middleware/auth.js';
import { doc } from '../../openapi/registry.js';
import { z } from '../../openapi/zod.js';
import { OrderSummary, OrderStatusEnum } from '../orders/orders.schemas.js';
import { getDashboard } from './analytics.service.js';

export const DashboardQuery = z.object({
  period: z.enum(['7d', '30d', '90d', '365d', 'all']).optional().openapi({ description: 'Default 30d. Ignored when "from" is set.' }),
  from: z.iso.datetime({ offset: true }).or(z.iso.date()).optional(),
  to: z.iso.datetime({ offset: true }).or(z.iso.date()).optional(),
});

const DashboardResponse = z
  .object({
    range: z.object({ from: z.iso.datetime().nullable(), to: z.iso.datetime(), granularity: z.enum(['day', 'week', 'month']) }),
    currency: z.string(),
    totals: z.object({
      totalOrders: z.number().int(), newOrders: z.number().int(), ordersInProduction: z.number().int(),
      completedOrders: z.number().int(), cancelledOrders: z.number().int(), totalRevenue: z.string(),
      paidOrders: z.number().int(), averageOrderValue: z.string(),
      pendingPayments: z.object({ count: z.number().int(), amount: z.string() }),
    }),
    ordersByStatus: z.array(z.object({ status: OrderStatusEnum, count: z.number().int() })),
    revenueByPeriod: z.array(z.object({ period: z.string(), revenue: z.string(), orders: z.number().int() })),
    popularMaterials: z.array(z.object({ materialId: z.uuid(), name: z.string(), orders: z.number().int(), quantity: z.number().int() })),
    recentOrders: z.array(OrderSummary),
  })
  .openapi('Dashboard');

doc({
  method: 'get', path: '/api/v1/admin/dashboard', tag: 'Admin: Dashboard', auth: ['dashboard:read'],
  summary: 'Dashboard statistics',
  description: '"New orders", "in production" and "pending payments" are current counts; the other totals and series use the selected period. '
    + 'Revenue = final price of orders with payment status PAID.',
  query: DashboardQuery, response: DashboardResponse,
});

export function dashboardRouter(): Router {
  const router = Router();
  router.get('/', requirePermission('dashboard:read'), async (req, res) => {
    const q = parse(DashboardQuery, req.query);
    ok(res, await getDashboard(q));
  });
  return router;
}
