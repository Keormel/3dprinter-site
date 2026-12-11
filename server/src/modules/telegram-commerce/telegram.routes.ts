import { Router } from 'express';
import { ok, parse, paginationMeta } from '../../common/http/respond.js';
import { rateLimits } from '../../common/middleware/rate-limit.js';
import { doc } from '../../openapi/registry.js';
import { z } from '../../openapi/zod.js';
import { OrderItemInput } from '../orders/order-items.js';
import {
  cleanText, ClientInput, CreateOrderResponse, IdempotencyHeaders, OrderSourceEnum, OrderStatusEnum, PublicOrder,
} from '../orders/orders.schemas.js';
import { FileRef } from '../uploads/uploads.schemas.js';
import { getSettings } from '../settings/settings.service.js';
import { authenticateInitData, requireTelegramUser } from './miniapp-auth.js';
import { createTelegramOrder, getOwnOrder, listOwnOrders } from './client-orders.service.js';
import { updateTelegramProfile, type TelegramUserWithClient } from './telegram-users.service.js';

// ───────────── Schemas ─────────────

const VerifyBody = z
  .strictObject({
    initData: z.string().min(1).max(8192).openapi({ description: 'Telegram.WebApp.initData, unmodified' }),
  })
  .openapi('TelegramAuthVerifyRequest');

const TelegramProfile = z
  .object({
    telegramUserId: z.string(),
    username: z.string().nullable(),
    firstName: z.string(),
    profileConfirmed: z.boolean(),
    contact: z.object({ name: z.string(), email: z.string().nullable(), phone: z.string().nullable() }),
  })
  .openapi('TelegramProfile');

const VerifyResponse = z
  .object({ token: z.string(), expiresAt: z.iso.datetime(), user: TelegramProfile })
  .openapi('TelegramAuthVerifyResponse');

const TelegramOrderBody = z
  .strictObject({
    items: z.array(OrderItemInput).min(1).max(50),
    files: z.array(FileRef).min(1, 'At least one 3D model file is required').max(50),
    comment: cleanText(4000).optional(),
    contact: ClientInput.pick({ name: true, phone: true }).extend({ email: ClientInput.shape.email.optional() }).optional()
      .openapi({ description: 'Optional: updates the contact details of your profile' }),
  })
  .openapi('TelegramCreateOrderRequest');

const ClientOrderSchema = PublicOrder.omit({ statusLabel: true }).extend({
  id: z.uuid(),
  source: OrderSourceEnum,
  statusLabel: z.object({ en: z.string(), ru: z.string() }),
  timeline: z.array(z.object({
    status: OrderStatusEnum,
    label: z.object({ en: z.string(), ru: z.string() }),
    state: z.enum(['done', 'current', 'pending', 'skipped']),
  })),
}).openapi('TelegramClientOrder');

const OrderRefParams = z.object({
  id: z.string().regex(/^(#?\d{1,9}|[0-9a-fA-F-]{36})$/).openapi({ param: { name: 'id', in: 'path' }, description: 'Order number or UUID', example: '1025' }),
});

const ListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
});

// ───────────── OpenAPI ─────────────

const tag = 'Telegram Mini App';
doc({
  method: 'post', path: '/api/v1/telegram/auth/verify', tag, auth: 'public',
  summary: 'Authenticate a Mini App user',
  description: 'Validates Telegram `initData` (HMAC-SHA256 with the bot token, freshness of `auth_date`) on the server and '
    + 'returns a short-lived session token for this Telegram user. A Telegram user id sent by the client is never trusted otherwise.',
  body: VerifyBody, response: VerifyResponse, errors: [401, 503],
});
doc({
  method: 'post', path: '/api/v1/telegram/orders', tag, auth: 'miniapp', headers: IdempotencyHeaders,
  summary: 'Create an order from the Mini App',
  description: 'Same order pipeline as the website (`source = TELEGRAM`). Files are uploaded with /uploads/presign + /uploads/confirm. '
    + 'Idempotent per Telegram user and `Idempotency-Key`.',
  body: TelegramOrderBody, response: CreateOrderResponse, status: 201, errors: [404, 409, 422, 503],
});
doc({
  method: 'get', path: '/api/v1/telegram/orders', tag, auth: 'miniapp', summary: 'My orders',
  description: 'Only orders placed by the authenticated Telegram user.', query: ListQuery, response: z.array(ClientOrderSchema), paginated: true,
});
doc({
  method: 'get', path: '/api/v1/telegram/orders/{id}', tag, auth: 'miniapp', summary: 'My order details and timeline',
  description: 'Orders of other users are reported as 404.', params: OrderRefParams, response: ClientOrderSchema, errors: [404],
});

doc({ method: 'get', path: '/api/v1/telegram/me', tag, auth: 'miniapp', summary: 'My Telegram profile', response: TelegramProfile });

const ShopConfig = z
  .object({
    acceptingOrders: z.boolean(),
    allowedExtensions: z.array(z.string()),
    maxFileSizeMb: z.number().int(),
    maxItemsPerOrder: z.number().int(),
    maxQuantityPerItem: z.number().int(),
    companyName: z.string(),
    supportTelegram: z.string().nullable(),
  })
  .openapi('TelegramShopConfig');

doc({ method: 'get', path: '/api/v1/telegram/config', tag, auth: 'miniapp', summary: 'Shop configuration for the Mini App', response: ShopConfig });

// ───────────── Router ─────────────

function toProfile(u: TelegramUserWithClient) {
  return {
    telegramUserId: u.telegramUserId.toString(),
    username: u.username,
    firstName: u.firstName,
    profileConfirmed: Boolean(u.profileConfirmedAt),
    contact: { name: u.client.name, email: u.client.email, phone: u.client.phone },
  };
}

export function telegramRouter(): Router {
  const router = Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.post('/auth/verify', rateLimits.telegramAuth(), async (req, res) => {
    const body = parse(VerifyBody, req.body);
    const session = await authenticateInitData(body.initData);
    ok(res, { token: session.token, expiresAt: session.expiresAt, user: toProfile(session.user) });
  });

  router.post('/orders', requireTelegramUser, rateLimits.createOrder(), async (req, res) => {
    const headers = parse(IdempotencyHeaders, { 'idempotency-key': req.get('idempotency-key') });
    const body = parse(TelegramOrderBody, req.body);
    const user = req.telegramUser!;
    if (body.contact) {
      await updateTelegramProfile(user.telegramUserId, {
        name: body.contact.name, email: body.contact.email ?? null, phone: body.contact.phone ?? null, confirm: true,
      });
    }
    const result = await createTelegramOrder({
      telegramUserId: user.telegramUserId,
      items: body.items,
      files: body.files,
      comment: body.comment,
      idempotencyKey: headers['idempotency-key'],
    });
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    ok(res, result.body, undefined, result.statusCode);
  });

  router.get('/orders', requireTelegramUser, async (req, res) => {
    const q = parse(ListQuery, req.query);
    const { total, items } = await listOwnOrders(req.telegramUser!.telegramUserId, q.page, q.pageSize);
    ok(res, items, paginationMeta(q.page, q.pageSize, total));
  });

  router.get('/orders/:id', requireTelegramUser, async (req, res) => {
    const { id } = parse(OrderRefParams, req.params);
    ok(res, await getOwnOrder(req.telegramUser!.telegramUserId, id));
  });

  router.get('/me', requireTelegramUser, (req, res) => {
    ok(res, toProfile(req.telegramUser!));
  });

  router.get('/config', requireTelegramUser, async (_req, res) => {
    const settings = await getSettings();
    ok(res, {
      acceptingOrders: settings.orders.acceptingOrders,
      allowedExtensions: settings.orders.allowedExtensions,
      maxFileSizeMb: settings.orders.maxFileSizeMb,
      maxItemsPerOrder: settings.orders.maxItemsPerOrder,
      maxQuantityPerItem: settings.orders.maxQuantityPerItem,
      companyName: settings.business.companyName,
      supportTelegram: settings.business.supportTelegram,
    });
  });

  return router;
}
