import { z } from '../../openapi/zod.js';

export const MaterialColor = z
  .object({
    code: z.string().regex(/^[a-z0-9-]{1,32}$/).openapi({ example: 'black' }),
    name: z.string().min(1).max(60).openapi({ example: 'Чёрный' }),
    hex: z.string().regex(/^#[0-9a-fA-F]{6}$/).openapi({ example: '#1a1a1e' }),
    surchargePercent: z.number().min(0).max(500).default(0),
    available: z.boolean().default(true),
  })
  .openapi('MaterialColor');

export const MaterialColors = z
  .array(MaterialColor)
  .max(100)
  .refine((colors) => new Set(colors.map((c) => c.code)).size === colors.length, 'Color codes must be unique');

const decimalString = (max: number, scale: number) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .refine((v) => new RegExp(`^\\d{1,${max}}(\\.\\d{1,${scale}})?$`).test(v), `Must be a non-negative decimal with up to ${scale} decimals`);

export const PricePerGram = decimalString(6, 4).openapi({ type: 'string', example: '0.0500' });
export const MoneyInput = decimalString(10, 2).openapi({ type: 'string', example: '45.00' });

export const PublicMaterial = z
  .object({
    id: z.uuid(),
    slug: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    pricePerGram: z.string().openapi({ example: '0.0500' }),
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
    pricePerGram: PricePerGram,
    available: z.boolean().default(true),
    colors: MaterialColors.default([]),
    sortOrder: z.int().min(0).max(10_000).default(0),
  })
  .openapi('CreateMaterialRequest');

export const UpdateMaterialBody = z
  .strictObject({
    name: z.string().min(1).max(80).optional(),
    description: z.string().max(2000).nullable().optional(),
    pricePerGram: PricePerGram.optional(),
    available: z.boolean().optional(),
    colors: MaterialColors.optional(),
    sortOrder: z.int().min(0).max(10_000).optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'At least one field is required')
  .openapi('UpdateMaterialRequest');

export const MaterialIdOrSlugParams = z.object({
  id: z.string().min(1).max(64).openapi({ param: { name: 'id', in: 'path' }, description: 'Material UUID or slug', example: 'pla' }),
});
