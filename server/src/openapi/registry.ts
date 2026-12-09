import { OpenAPIRegistry, OpenApiGeneratorV31, type RouteConfig } from '@asteasolutions/zod-to-openapi';
import type { ZodType } from 'zod';
import { z } from './zod.js';
import type { Permission } from '../common/auth/permissions.js';

export const registry = new OpenAPIRegistry();

registry.registerComponent('securitySchemes', 'bearerAuth', {
  type: 'http',
  scheme: 'bearer',
  bearerFormat: 'JWT',
  description: 'Access token from POST /api/v1/auth/login or /auth/refresh. Keep it in memory only.',
});
registry.registerComponent('securitySchemes', 'miniAppAuth', {
  type: 'http',
  scheme: 'bearer',
  bearerFormat: 'JWT',
  description: 'Telegram Mini App session token from POST /api/v1/telegram/auth/verify (verified initData). Not valid for admin endpoints.',
});
registry.registerComponent('securitySchemes', 'refreshCookie', {
  type: 'apiKey',
  in: 'cookie',
  name: 'ps_refresh',
  description: 'HttpOnly refresh-token cookie set by the login endpoint. Requires the X-Requested-With header (CSRF).',
});

export const ErrorSchema = registry.register(
  'Error',
  z
    .object({
      success: z.literal(false),
      error: z.object({
        code: z.string().openapi({ example: 'ORDER_NOT_FOUND' }),
        message: z.string().openapi({ example: 'Order not found' }),
        details: z.unknown().optional(),
        requestId: z.string().optional(),
      }),
    })
    .openapi('Error'),
);

export const PaginationSchema = registry.register(
  'Pagination',
  z.object({ page: z.number().int(), pageSize: z.number().int(), total: z.number().int(), totalPages: z.number().int() }),
);

const STATUS_TEXT: Record<number, string> = {
  400: 'Validation error / bad request',
  401: 'Not authenticated or token invalid/expired',
  403: 'Authenticated but lacking permission (or CSRF check failed)',
  404: 'Resource not found',
  409: 'Conflict with current state',
  413: 'Payload too large',
  422: 'Business rule violation',
  429: 'Rate limited',
  503: 'Dependency unavailable',
};

interface DocRoute {
  method: 'get' | 'post' | 'patch' | 'delete' | 'put';
  path: string;
  tag: string;
  summary: string;
  description?: string;
  /** 'public' (no auth), 'cookie' (refresh cookie), or permissions required with a Bearer token. */
  auth: 'public' | 'cookie' | 'bearer' | 'miniapp' | Permission[];
  body?: ZodType;
  query?: z.ZodObject;
  params?: z.ZodObject;
  headers?: z.ZodObject;
  /** Schema of `data`. Omit for 204. */
  response?: ZodType;
  status?: 200 | 201 | 204;
  paginated?: boolean;
  errors?: number[];
  /** Override for non-JSON responses (CSV, redirects). */
  rawResponse?: RouteConfig['responses'];
}

export function doc(route: DocRoute): void {
  const errors = new Set([...(route.errors ?? []), ...(route.body || route.query ? [400] : []), 429]);
  if (route.auth !== 'public') {
    errors.add(401);
    if (route.auth !== 'cookie' && route.auth !== 'miniapp') errors.add(403);
  }
  if (route.auth === 'cookie') errors.add(403);

  const permissionNote = Array.isArray(route.auth) && route.auth.length > 0
    ? `\n\n**Required permissions:** ${route.auth.map((p) => `\`${p}\``).join(', ')}`
    : '';

  const status = route.status ?? 200;
  const envelope = route.response
    ? z.object({
        success: z.literal(true),
        data: route.response,
        ...(route.paginated ? { meta: z.object({ pagination: PaginationSchema }) } : {}),
      })
    : undefined;

  const responses: RouteConfig['responses'] = route.rawResponse ?? {
    [status]: envelope
      ? { description: 'Success', content: { 'application/json': { schema: envelope } } }
      : { description: 'Success (no content)' },
  };
  for (const code of [...errors].sort()) {
    responses[code] = { description: STATUS_TEXT[code] ?? 'Error', content: { 'application/json': { schema: ErrorSchema } } };
  }

  registry.registerPath({
    method: route.method,
    path: route.path,
    tags: [route.tag],
    summary: route.summary,
    description: (route.description ?? '') + permissionNote,
    security:
      route.auth === 'public' ? [] : route.auth === 'cookie' ? [{ refreshCookie: [] }]
        : route.auth === 'miniapp' ? [{ miniAppAuth: [] }] : [{ bearerAuth: [] }],
    request: {
      ...(route.body ? { body: { required: true, content: { 'application/json': { schema: route.body } } } } : {}),
      ...(route.query ? { query: route.query } : {}),
      ...(route.params ? { params: route.params } : {}),
      ...(route.headers ? { headers: route.headers } : {}),
    },
    responses,
  });
}

export function generateOpenApiDocument(serverUrl: string): ReturnType<OpenApiGeneratorV31['generateDocument']> {
  const generator = new OpenApiGeneratorV31(registry.definitions);
  return generator.generateDocument({
    openapi: '3.1.0',
    info: {
      title: '3D Print Platform API',
      version: '1.0.0',
      description: [
        'REST API for the 3D printing order platform.',
        '',
        '**Envelope:** successful responses are `{ "success": true, "data": …, "meta"? }`; errors are',
        '`{ "success": false, "error": { "code", "message", "details"?, "requestId" } }`.',
        '',
        '**Prices** are not handled by the platform: orders carry no amounts.',
        '',
        '**Telegram Mini App:** `POST /telegram/auth/verify` with the signed `initData` returns a client session token for the',
        '`/telegram/*` and `/web3/*` endpoints. Wallets are linked with SIWE (EIP-4361); no keys are ever requested.',
        '',
        '**Auth:** `POST /auth/login` returns a short-lived access token (send as `Authorization: Bearer …`) and sets an',
        'HttpOnly refresh cookie. Call `POST /auth/refresh` with `credentials: "include"` and the `X-Requested-With` header to rotate it.',
        '',
        '**Real-time:** Socket.IO namespace `/admin` (auth: `{ token: <accessToken> }`). Events: `order.created`, `order.updated`,',
        '`order.status.changed`, `order.deleted`, `notification.created`, `dashboard.updated`.',
      ].join('\n'),
    },
    servers: [{ url: serverUrl }],
  });
}

/** Common reusable param schemas. */
export const IdParams = z.object({ id: z.uuid().openapi({ param: { name: 'id', in: 'path' }, example: '7d1f4c1e-8c3a-4b59-9a2e-0a8f0b3c9d11' }) });
