import { Router } from 'express';
import { ok, created, parse, paginationMeta } from '../../common/http/respond.js';
import { requirePermission } from '../../common/middleware/auth.js';
import { rateLimits } from '../../common/middleware/rate-limit.js';
import { actorFromAdmin } from '../../common/http/types.js';
import { audit } from '../audit/audit.service.js';
import { doc, IdParams } from '../../openapi/registry.js';
import { z } from '../../openapi/zod.js';
import * as orders from './orders.service.js';
import * as admin from './orders.admin.service.js';
import { changeOrderStatus } from './order-status.service.js';
import {
  AddNoteBody, ChangeStatusBody, CreateOrderBody, CreateOrderResponse, ExportQuery, HistoryEntry, IdempotencyHeaders,
  OrderDetail, OrderListQuery, OrderSummary, PublicOrder, TrackingParams, UpdateOrderBody,
} from './orders.schemas.js';
import type { OrderStatus } from '../../generated/prisma/enums.js';

// ───────────── OpenAPI ─────────────

doc({
  method: 'post', path: '/api/v1/orders', tag: 'Orders', auth: 'public', headers: IdempotencyHeaders,
  summary: 'Create an order',
  description: 'Creates the client (or matches by e-mail), the order and its items, attaches confirmed uploads, calculates '
    + 'a preliminary estimate and queues a Telegram notification — all in one transaction.\n\n'
    + '**Idempotency:** the `Idempotency-Key` header is required. Repeating a request with the same key and body returns the '
    + 'original response (with `Idempotent-Replayed: true`); the same key with a different body returns 422.',
  body: CreateOrderBody, response: CreateOrderResponse, status: 201, errors: [404, 409, 422, 503],
});
doc({
  method: 'get', path: '/api/v1/orders/track/{token}', tag: 'Orders', auth: 'public',
  summary: 'Public order tracking',
  description: 'Uses the secret tracking token returned at order creation. Never exposes internal comments, admin data or ids.',
  params: TrackingParams, response: PublicOrder, errors: [404],
});

const tag = 'Admin: Orders';
doc({ method: 'get', path: '/api/v1/admin/orders', tag, auth: ['orders:read'], summary: 'List orders', description: 'Pagination, search, filtering and sorting.', query: OrderListQuery, response: z.array(OrderSummary), paginated: true });
doc({
  method: 'get', path: '/api/v1/admin/orders/export', tag, auth: ['orders:export'], summary: 'Export orders as CSV',
  description: `Same filters as the list endpoint. Up to ${admin.MAX_EXPORT_ROWS} rows, UTF-8 with BOM (Excel-friendly).`,
  query: ExportQuery,
  rawResponse: { 200: { description: 'CSV file', content: { 'text/csv': { schema: z.string() } } } },
});
doc({ method: 'get', path: '/api/v1/admin/orders/{id}', tag, auth: ['orders:read'], summary: 'Get order details', params: IdParams, response: OrderDetail, errors: [404] });
doc({
  method: 'patch', path: '/api/v1/admin/orders/{id}', tag, auth: ['orders:update'], summary: 'Update order',
  description: 'Admin comment, final price (order and per item) and payment status. Prices are locked from PAID onwards. Status changes use /status.',
  params: IdParams, body: UpdateOrderBody, response: OrderDetail, errors: [404, 422],
});
doc({
  method: 'patch', path: '/api/v1/admin/orders/{id}/status', tag, auth: ['orders:status'], summary: 'Change order status',
  description: 'Validated against the lifecycle state machine and the caller\'s role (MANAGER: REVIEWING, IN_PRODUCTION, COMPLETED, SHIPPED). '
    + 'QUOTED / AWAITING_PAYMENT / PAID require a final price. Recorded in the status history.',
  params: IdParams, body: ChangeStatusBody,
  response: z.object({ id: z.uuid(), orderNumber: z.number().int(), oldStatus: z.string(), newStatus: z.string(), updatedAt: z.iso.datetime() }),
  errors: [404, 409, 422],
});
doc({ method: 'delete', path: '/api/v1/admin/orders/{id}', tag, auth: ['orders:delete'], summary: 'Delete order (soft)', description: 'Hides the order; history and files are kept.', params: IdParams, status: 204, errors: [404] });
doc({
  method: 'post', path: '/api/v1/admin/orders/{id}/notes', tag, auth: ['orders:notes'], summary: 'Add internal note', params: IdParams, body: AddNoteBody,
  response: z.object({ id: z.uuid(), content: z.string(), createdAt: z.iso.datetime(), admin: z.object({ id: z.uuid(), name: z.string() }) }),
  status: 201, errors: [404],
});
doc({ method: 'get', path: '/api/v1/admin/orders/{id}/history', tag, auth: ['orders:read'], summary: 'Status history', params: IdParams, response: z.array(HistoryEntry), errors: [404] });
doc({
  method: 'post', path: '/api/v1/admin/orders/{id}/tracking-link', tag, auth: ['orders:update'], summary: 'Issue a new tracking link',
  description: 'Generates a new tracking token (the previous link stops working). Use when a client lost their link.',
  params: IdParams, response: z.object({ trackingToken: z.string(), trackingUrl: z.url() }), status: 201, errors: [404],
});

// ───────────── Routers ─────────────

export function publicOrdersRouter(): Router {
  const router = Router();

  router.post('/', rateLimits.createOrder(), async (req, res) => {
    const headers = parse(IdempotencyHeaders, { 'idempotency-key': req.get('idempotency-key') });
    const body = parse(CreateOrderBody, req.body);
    const result = await orders.createOrder(body, headers['idempotency-key'], req.ip);
    res.set('Cache-Control', 'no-store');
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    ok(res, result.body, undefined, result.statusCode);
  });

  router.get('/track/:token', rateLimits.tracking(), async (req, res) => {
    const { token } = parse(TrackingParams, req.params);
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    ok(res, await orders.getOrderByTrackingToken(token));
  });

  return router;
}

export function adminOrdersRouter(): Router {
  const router = Router();

  router.get('/', requirePermission('orders:read'), async (req, res) => {
    const q = parse(OrderListQuery, req.query);
    const { total, items } = await admin.listOrders(q);
    ok(res, items, paginationMeta(q.page, q.pageSize, total));
  });

  // Must be registered before "/:id".
  router.get('/export', requirePermission('orders:export'), async (req, res) => {
    const q = parse(ExportQuery, req.query);
    const actor = actorFromAdmin(req.admin!, req.ip);
    await audit(actor, { action: 'order.export', entityType: 'order', metadata: { filters: req.query } });
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="orders-${stamp}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    for await (const chunk of admin.exportOrdersCsv(q)) {
      if (!res.write(chunk)) await new Promise((resolve) => res.once('drain', resolve));
    }
    res.end();
  });

  router.get('/:id', requirePermission('orders:read'), async (req, res) => {
    const { id } = parse(IdParams, req.params);
    ok(res, await admin.getOrderDetail(id, req.admin!.role));
  });

  router.patch('/:id', requirePermission('orders:update'), async (req, res) => {
    const { id } = parse(IdParams, req.params);
    const body = parse(UpdateOrderBody, req.body);
    ok(res, await admin.updateOrder(id, body, actorFromAdmin(req.admin!, req.ip)));
  });

  router.patch('/:id/status', requirePermission('orders:status'), async (req, res) => {
    const { id } = parse(IdParams, req.params);
    const body = parse(ChangeStatusBody, req.body);
    ok(res, await changeOrderStatus(id, body.status as OrderStatus, actorFromAdmin(req.admin!, req.ip), { comment: body.comment }));
  });

  router.delete('/:id', requirePermission('orders:delete'), async (req, res) => {
    const { id } = parse(IdParams, req.params);
    await admin.deleteOrder(id, actorFromAdmin(req.admin!, req.ip));
    res.status(204).end();
  });

  router.post('/:id/notes', requirePermission('orders:notes'), async (req, res) => {
    const { id } = parse(IdParams, req.params);
    const body = parse(AddNoteBody, req.body);
    created(res, await admin.addNote(id, body.content, actorFromAdmin(req.admin!, req.ip)));
  });

  router.get('/:id/history', requirePermission('orders:read'), async (req, res) => {
    const { id } = parse(IdParams, req.params);
    ok(res, await admin.getHistory(id));
  });

  router.post('/:id/tracking-link', requirePermission('orders:update'), async (req, res) => {
    const { id } = parse(IdParams, req.params);
    res.set('Cache-Control', 'no-store');
    created(res, await admin.rotateTrackingToken(id, actorFromAdmin(req.admin!, req.ip)));
  });

  return router;
}
