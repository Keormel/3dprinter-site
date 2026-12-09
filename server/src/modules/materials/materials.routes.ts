import { Router } from 'express';
import { ok, created, parse } from '../../common/http/respond.js';
import { requirePermission } from '../../common/middleware/auth.js';
import { actorFromAdmin } from '../../common/http/types.js';
import { doc, IdParams } from '../../openapi/registry.js';
import { z } from '../../openapi/zod.js';
import {
  AdminMaterial, CreateMaterialBody, MaterialIdOrSlugParams, PublicMaterial, UpdateMaterialBody,
} from './materials.schemas.js';
import * as materials from './materials.service.js';

const AdminListQuery = z.object({ includeArchived: z.enum(['true', 'false']).optional() });

doc({ method: 'get', path: '/api/v1/materials', tag: 'Catalog', auth: 'public', summary: 'List available materials', description: 'Materials and colors currently offered for ordering.', response: z.array(PublicMaterial) });
doc({ method: 'get', path: '/api/v1/materials/{id}', tag: 'Catalog', auth: 'public', summary: 'Get material by UUID or slug', params: MaterialIdOrSlugParams, response: PublicMaterial, errors: [404] });

doc({ method: 'get', path: '/api/v1/admin/materials', tag: 'Admin: Materials', auth: ['materials:read'], summary: 'List materials (admin)', query: AdminListQuery, response: z.array(AdminMaterial) });
doc({ method: 'post', path: '/api/v1/admin/materials', tag: 'Admin: Materials', auth: ['materials:write'], summary: 'Create material', body: CreateMaterialBody, response: AdminMaterial, status: 201, errors: [409] });
doc({ method: 'patch', path: '/api/v1/admin/materials/{id}', tag: 'Admin: Materials', auth: ['materials:write'], summary: 'Update material', description: 'Price changes apply to new estimates only; existing orders keep their snapshots.', params: IdParams, body: UpdateMaterialBody, response: AdminMaterial, errors: [404] });
doc({
  method: 'delete', path: '/api/v1/admin/materials/{id}', tag: 'Admin: Materials', auth: ['materials:write'], summary: 'Delete or archive material',
  description: 'If any order references the material it is archived (hidden from the catalog) instead of deleted.',
  params: IdParams, response: z.object({ deleted: z.boolean(), archived: z.boolean() }), errors: [404],
});
doc({ method: 'post', path: '/api/v1/admin/materials/{id}/restore', tag: 'Admin: Materials', auth: ['materials:write'], summary: 'Restore archived material', params: IdParams, response: AdminMaterial, errors: [404] });

export function publicMaterialsRouter(): Router {
  const router = Router();
  router.get('/', async (_req, res) => {
    res.set('Cache-Control', 'public, max-age=60');
    ok(res, await materials.listPublicMaterials());
  });
  router.get('/:id', async (req, res) => {
    const { id } = parse(MaterialIdOrSlugParams, req.params);
    ok(res, await materials.getPublicMaterial(id));
  });
  return router;
}

export function adminMaterialsRouter(): Router {
  const router = Router();
  router.get('/', requirePermission('materials:read'), async (req, res) => {
    const q = parse(AdminListQuery, req.query);
    ok(res, await materials.listAdminMaterials(q.includeArchived === 'true'));
  });
  router.post('/', requirePermission('materials:write'), async (req, res) => {
    const body = parse(CreateMaterialBody, req.body);
    created(res, await materials.createMaterial(body, actorFromAdmin(req.admin!, req.ip)));
  });
  router.patch('/:id', requirePermission('materials:write'), async (req, res) => {
    const { id } = parse(IdParams, req.params);
    const body = parse(UpdateMaterialBody, req.body);
    ok(res, await materials.updateMaterial(id, body, actorFromAdmin(req.admin!, req.ip)));
  });
  router.delete('/:id', requirePermission('materials:write'), async (req, res) => {
    const { id } = parse(IdParams, req.params);
    ok(res, await materials.deleteMaterial(id, actorFromAdmin(req.admin!, req.ip)));
  });
  router.post('/:id/restore', requirePermission('materials:write'), async (req, res) => {
    const { id } = parse(IdParams, req.params);
    ok(res, await materials.restoreMaterial(id, actorFromAdmin(req.admin!, req.ip)));
  });
  return router;
}
