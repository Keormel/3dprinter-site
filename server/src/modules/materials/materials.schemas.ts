import { z } from '../../openapi/zod.js';

export const MaterialColor = z
  .object({
    code: z.string().regex(/^[a-z0-9-]{1,32}$/).openapi({ example: 'black' }),
    name: z.string().min(1).max(60).openapi({ example: 'Чёрный' }),
    hex: z.string().regex(/^#[0-9a-fA-F]{6}$/).openapi({ example: '#1a1a1e' }),
    available: z.boolean().default(true),
  })
  .openapi('MaterialColor');

export const MaterialColors = z
  .array(MaterialColor)
  .max(100)
  .refine((colors) => new Set(colors.map((c) => c.code)).size === colors.length, 'Color codes must be unique');

export const PublicMaterial = z
  .object({
    id: z.uuid(),
    slug: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    available: z.boolean(),
    colors: z.array(MaterialColor),
  })
  .openapi('Material');

export const AdminMaterial = PublicMaterial.extend({
  sortOrder: z.number().int(),
  archivedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  orderItemCount: z.number().int(),
}).openapi('AdminMaterial');

export const CreateMaterialBody = z
  .strictObject({
    slug: z.string().regex(/^[a-z0-9-]{2,40}$/).openapi({ example: 'pla' }),
    name: z.string().min(1).max(80),
    description: z.string().max(2000).nullable().optional(),
    available: z.boolean().default(true),
    colors: MaterialColors.default([]),
    sortOrder: z.int().min(0).max(10_000).default(0),
  })
  .openapi('CreateMaterialRequest');

export const UpdateMaterialBody = z
  .strictObject({
    name: z.string().min(1).max(80).optional(),
    description: z.string().max(2000).nullable().optional(),
    available: z.boolean().optional(),
    colors: MaterialColors.optional(),
    sortOrder: z.int().min(0).max(10_000).optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'At least one field is required')
  .openapi('UpdateMaterialRequest');

export const MaterialIdOrSlugParams = z.object({
  id: z.string().min(1).max(64).openapi({ param: { name: 'id', in: 'path' }, description: 'Material UUID or slug', example: 'pla' }),
});
