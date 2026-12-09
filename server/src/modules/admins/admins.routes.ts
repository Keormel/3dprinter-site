import { Router } from 'express';
import { ok, created, parse, paginationMeta } from '../../common/http/respond.js';
import { requirePermission } from '../../common/middleware/auth.js';
import { actorFromAdmin } from '../../common/http/types.js';
import { prisma, Prisma } from '../../database/prisma.js';
import { doc, IdParams } from '../../openapi/registry.js';
import { z } from '../../openapi/zod.js';
import * as admins from './admins.service.js';
import { AdminView, CreateAdminBody, UpdateAdminBody } from './admins.schemas.js';

doc({ method: 'get', path: '/api/v1/admin/admins', tag: 'Admin: Accounts', auth: ['admins:manage'], summary: 'List admin accounts', response: z.array(AdminView) });
doc({ method: 'post', path: '/api/v1/admin/admins', tag: 'Admin: Accounts', auth: ['admins:manage'], summary: 'Create admin account', body: CreateAdminBody, response: AdminView, status: 201, errors: [409] });
doc({
  method: 'patch', path: '/api/v1/admin/admins/{id}', tag: 'Admin: Accounts', auth: ['admins:manage'], summary: 'Update admin account',
  description: 'Deactivating, changing the role or resetting the password revokes all sessions of that admin.',
  params: IdParams, body: UpdateAdminBody, response: AdminView, errors: [404, 409, 422],
});

const AuditQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
  entityType: z.string().max(64).optional(),
  entityId: z.string().max(64).optional(),
  adminId: z.uuid().optional(),
  action: z.string().max(64).optional(),
});
const AuditEntry = z.object({
  id: z.uuid(), adminId: z.uuid().nullable(), actorType: z.string(), actorLabel: z.string().nullable(), action: z.string(),
  entityType: z.string(), entityId: z.string().nullable(), metadata: z.unknown(), ip: z.string().nullable(), createdAt: z.iso.datetime(),
}).openapi('AuditLogEntry');
doc({ method: 'get', path: '/api/v1/admin/audit-logs', tag: 'Admin: Audit', auth: ['audit:read'], summary: 'Audit log', query: AuditQuery, response: z.array(AuditEntry), paginated: true });

export function adminsRouter(): Router {
  const router = Router();
  router.use(requirePermission('admins:manage'));
  router.get('/', async (_req, res) => ok(res, await admins.listAdmins()));
  router.post('/', async (req, res) => {
    created(res, await admins.createAdmin(parse(CreateAdminBody, req.body), actorFromAdmin(req.admin!, req.ip)));
  });
  router.patch('/:id', async (req, res) => {
    const { id } = parse(IdParams, req.params);
    ok(res, await admins.updateAdmin(id, parse(UpdateAdminBody, req.body), actorFromAdmin(req.admin!, req.ip)));
  });
  return router;
}

export function auditRouter(): Router {
  const router = Router();
  router.get('/', requirePermission('audit:read'), async (req, res) => {
    const q = parse(AuditQuery, req.query);
    const where: Prisma.AuditLogWhereInput = {
      ...(q.entityType ? { entityType: q.entityType } : {}),
      ...(q.entityId ? { entityId: q.entityId } : {}),
      ...(q.adminId ? { adminId: q.adminId } : {}),
      ...(q.action ? { action: q.action } : {}),
    };
    const [total, rows] = await Promise.all([
      prisma.auditLog.count({ where }),
      prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    ]);
    ok(res, rows, paginationMeta(q.page, q.pageSize, total));
  });
  return router;
}
