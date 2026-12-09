import { Router } from 'express';
import { ok, parse } from '../../common/http/respond.js';
import { requirePermission } from '../../common/middleware/auth.js';
import { actorFromAdmin } from '../../common/http/types.js';
import { doc } from '../../openapi/registry.js';
import { getSettings, SettingsPatch, SettingsSchema, updateSettings } from './settings.service.js';

doc({ method: 'get', path: '/api/v1/admin/settings', tag: 'Admin: Settings', auth: ['settings:read'], summary: 'Get settings', response: SettingsSchema });
doc({
  method: 'patch', path: '/api/v1/admin/settings', tag: 'Admin: Settings', auth: ['settings:write'],
  summary: 'Update settings', description: 'Partial update per section. Unknown fields are rejected.',
  body: SettingsPatch, response: SettingsSchema,
});

export function settingsRouter(): Router {
  const router = Router();
  router.get('/', requirePermission('settings:read'), async (_req, res) => ok(res, await getSettings()));
  router.patch('/', requirePermission('settings:write'), async (req, res) => {
    const patch = parse(SettingsPatch, req.body);
    ok(res, await updateSettings(patch, actorFromAdmin(req.admin!, req.ip)));
  });
  return router;
}
