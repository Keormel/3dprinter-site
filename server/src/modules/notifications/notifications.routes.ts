import { Router } from 'express';
import { ok, parse, paginationMeta } from '../../common/http/respond.js';
import { requirePermission } from '../../common/middleware/auth.js';
import { actorFromAdmin } from '../../common/http/types.js';
import { doc, IdParams } from '../../openapi/registry.js';
import { z } from '../../openapi/zod.js';
import { listNotifications, retryNotification } from './notifications.service.js';

const Query = z.object({
  status: z.enum(['PENDING', 'PROCESSING', 'SENT', 'FAILED']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
const NotificationView = z.object({
  id: z.uuid(), type: z.enum(['ORDER_CREATED', 'ORDER_STATUS_CHANGED']), channel: z.literal('TELEGRAM'),
  status: z.enum(['PENDING', 'PROCESSING', 'SENT', 'FAILED']), attempts: z.number().int(), lastError: z.string().nullable(),
  sentAt: z.iso.datetime().nullable(), createdAt: z.iso.datetime(), orderId: z.uuid().nullable(), orderNumber: z.number().int().nullable(),
  deliveredChats: z.number().int(),
}).openapi('Notification');

doc({ method: 'get', path: '/api/v1/admin/notifications', tag: 'Admin: Notifications', auth: ['notifications:read'], summary: 'List notifications', description: 'Delivery log of Telegram notifications (filter FAILED to find undelivered ones).', query: Query, response: z.array(NotificationView), paginated: true });
doc({ method: 'post', path: '/api/v1/admin/notifications/{id}/retry', tag: 'Admin: Notifications', auth: ['notifications:manage'], summary: 'Retry a notification', description: 'Re-queues a failed/pending notification. Chats that already received it are skipped.', params: IdParams, response: z.object({ queued: z.boolean() }), errors: [404, 409, 503] });

export function notificationsRouter(): Router {
  const router = Router();
  router.get('/', requirePermission('notifications:read'), async (req, res) => {
    const q = parse(Query, req.query);
    const { total, items } = await listNotifications(q);
    ok(res, items, paginationMeta(q.page, q.pageSize, total));
  });
  router.post('/:id/retry', requirePermission('notifications:manage'), async (req, res) => {
    const { id } = parse(IdParams, req.params);
    ok(res, await retryNotification(id, actorFromAdmin(req.admin!, req.ip)));
  });
  return router;
}
