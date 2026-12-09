import { Router } from 'express';
import { ok, created, parse } from '../../common/http/respond.js';
import { requirePermission } from '../../common/middleware/auth.js';
import { rateLimits } from '../../common/middleware/rate-limit.js';
import { actorFromAdmin } from '../../common/http/types.js';
import { doc, IdParams } from '../../openapi/registry.js';
import { z } from '../../openapi/zod.js';
import * as pricing from './pricing.service.js';
import { CreatePricingRuleBody, EstimateBody, EstimateResponse, PricingRuleSchema, UpdatePricingRuleBody } from './pricing.schemas.js';

doc({
  method: 'post', path: '/api/v1/pricing/estimate', tag: 'Pricing', auth: 'public',
  summary: 'Preliminary price estimate',
  description: 'Calculates a preliminary estimate on the server from material, color, quantity, quality, infill, '
    + 'optional per-part weight and post-processing. The result is never binding: the final price is confirmed by an administrator.',
  body: EstimateBody, response: EstimateResponse, errors: [422],
});
doc({ method: 'get', path: '/api/v1/admin/pricing-rules', tag: 'Admin: Pricing', auth: ['pricing:read'], summary: 'List pricing rules', response: z.array(PricingRuleSchema) });
doc({ method: 'post', path: '/api/v1/admin/pricing-rules', tag: 'Admin: Pricing', auth: ['pricing:write'], summary: 'Create pricing rule', body: CreatePricingRuleBody, response: PricingRuleSchema, status: 201 });
doc({ method: 'patch', path: '/api/v1/admin/pricing-rules/{id}', tag: 'Admin: Pricing', auth: ['pricing:write'], summary: 'Update pricing rule', description: 'Existing orders are not affected.', params: IdParams, body: UpdatePricingRuleBody, response: PricingRuleSchema, errors: [404] });
doc({ method: 'post', path: '/api/v1/admin/pricing-rules/{id}/activate', tag: 'Admin: Pricing', auth: ['pricing:write'], summary: 'Activate pricing rule', description: 'Deactivates the previously active rule.', params: IdParams, response: PricingRuleSchema, errors: [404] });

export function publicPricingRouter(): Router {
  const router = Router();
  router.post('/estimate', rateLimits.estimate(), async (req, res) => {
    const body = parse(EstimateBody, req.body);
    ok(res, await pricing.estimate(body.items));
  });
  return router;
}

export function adminPricingRouter(): Router {
  const router = Router();
  router.get('/', requirePermission('pricing:read'), async (_req, res) => ok(res, await pricing.listRules()));
  router.post('/', requirePermission('pricing:write'), async (req, res) => {
    created(res, await pricing.createRule(parse(CreatePricingRuleBody, req.body), actorFromAdmin(req.admin!, req.ip)));
  });
  router.patch('/:id', requirePermission('pricing:write'), async (req, res) => {
    const { id } = parse(IdParams, req.params);
    ok(res, await pricing.updateRule(id, parse(UpdatePricingRuleBody, req.body), actorFromAdmin(req.admin!, req.ip)));
  });
  router.post('/:id/activate', requirePermission('pricing:write'), async (req, res) => {
    const { id } = parse(IdParams, req.params);
    ok(res, await pricing.activateRule(id, actorFromAdmin(req.admin!, req.ip)));
  });
  return router;
}
