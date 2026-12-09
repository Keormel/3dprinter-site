import { z } from '../../openapi/zod.js';

export const ClientListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(200).optional(),
  sortBy: z.enum(['createdAt', 'updatedAt', 'name', 'email']).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export const ClientSchema = z
  .object({
    id: z.uuid(), name: z.string(), email: z.string().nullable(), phone: z.string().nullable(), telegramUsername: z.string().nullable(),
    createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(),
    orderCount: z.number().int(), lastOrderAt: z.iso.datetime().nullable(),
    telegramUserId: z.string().nullable().openapi({ description: 'Linked Telegram account (Telegram clients)' }),
    wallet: z.object({ address: z.string(), chainId: z.number().int(), verifiedAt: z.iso.datetime().nullable() }).nullable(),
  })
  .openapi('Client');

export const UpdateClientBody = z
  .strictObject({
    name: z.string().trim().min(1).max(120).optional(),
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)).nullable().optional(),
    phone: z.string().trim().regex(/^\+?[0-9 ()-]{6,24}$/).nullable().optional(),
    telegramUsername: z.string().trim().transform((s) => s.replace(/^@/, '')).pipe(z.string().regex(/^[A-Za-z0-9_]{5,32}$/)).nullable().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'At least one field is required')
  .openapi('UpdateClientRequest');

export const ClientOrdersQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
