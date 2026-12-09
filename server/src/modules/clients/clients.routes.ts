import { Router } from 'express';
import { ok, parse, paginationMeta } from '../../common/http/respond.js';
import { requirePermission } from '../../common/middleware/auth.js';
import { actorFromAdmin } from '../../common/http/types.js';
import { doc, IdParams } from '../../openapi/registry.js';
import { z } from '../../openapi/zod.js';
import * as clients from './clients.service.js';
import { listOrders } from '../orders/orders.admin.service.js';
import { OrderSummary } from '../orders/orders.schemas.js';
import { ClientListQuery, ClientOrdersQuery, ClientSchema, UpdateClientBody } from './clients.schemas.js';

const tag = 'Admin: Clients';
doc({ method: 'get', path: '/api/v1/admin/clients', tag, auth: ['clients:read'], summary: 'List clients', query: ClientListQuery, response: z.array(ClientSchema), paginated: true });
doc({ method: 'get', path: '/api/v1/admin/clients/{id}', tag, auth: ['clients:read'], summary: 'Get client', params: IdParams, response: ClientSchema, errors: [404] });
doc({ method: 'get', path: '/api/v1/admin/clients/{id}/orders', tag, auth: ['clients:read', 'orders:read'], summary: 'Orders of a client', params: IdParams, query: ClientOrdersQuery, response: z.array(OrderSummary), paginated: true, errors: [404] });
doc({ method: 'patch', path: '/api/v1/admin/clients/{id}', tag, auth: ['clients:update'], summary: 'Update client', params: IdParams, body: UpdateClientBody, response: ClientSchema, errors: [404, 409] });

export function adminClientsRouter(): Router {
  const router = Router();
  router.get('/', requirePermission('clients:read'), async (req, res) => {
    const q = parse(ClientListQuery, req.query);
    const { total, items } = await clients.listClients(q);
    ok(res, items, paginationMeta(q.page, q.pageSize, total));
  });
  router.get('/:id', requirePermission('clients:read'), async (req, res) => {
    const { id } = parse(IdParams, req.params);
    ok(res, await clients.getClient(id));
  });
  router.get('/:id/orders', requirePermission('clients:read', 'orders:read'), async (req, res) => {
    const { id } = parse(IdParams, req.params);
    const q = parse(ClientOrdersQuery, req.query);
    await clients.getClient(id);
    const { total, items } = await listOrders({ ...q, clientId: id, sortBy: 'createdAt', sortOrder: 'desc' });
    ok(res, items, paginationMeta(q.page, q.pageSize, total));
  });
  router.patch('/:id', requirePermission('clients:update'), async (req, res) => {
    const { id } = parse(IdParams, req.params);
    ok(res, await clients.updateClient(id, parse(UpdateClientBody, req.body), actorFromAdmin(req.admin!, req.ip)));
  });
  return router;
}
