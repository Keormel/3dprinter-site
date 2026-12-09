import type { z as Z } from 'zod';
import { z } from '../../openapi/zod.js';
import { prisma, type Db } from '../../database/prisma.js';
import { Errors } from '../../lib/errors.js';
import { findMaterial, parseColors } from '../materials/materials.service.js';
import { getSettings } from '../settings/settings.service.js';
import type { Material } from '../../generated/prisma/client.js';
import type { PrintQuality } from '../../generated/prisma/enums.js';

/** Print configuration of order items. The platform does not calculate prices. */

export const PRINT_QUALITIES = ['DRAFT', 'STANDARD', 'HIGH', 'ULTRA'] as const satisfies readonly PrintQuality[];
export const PrintQualityEnum = z.enum(PRINT_QUALITIES).openapi('PrintQuality');

/** Default layer height per quality, mm. */
export const QUALITY_LAYER_HEIGHT: Record<PrintQuality, number> = {
  DRAFT: 0.28,
  STANDARD: 0.2,
  HIGH: 0.16,
  ULTRA: 0.08,
};

export const POST_PROCESSING_OPTIONS: Record<string, string> = {
  support_removal: 'Support removal',
  sanding: 'Sanding',
  priming: 'Priming',
  painting: 'Painting',
};

export const OrderItemInput = z
  .strictObject({
    materialId: z.string().min(1).max(64).openapi({ description: 'Material UUID or slug', example: 'pla' }),
    color: z.string().regex(/^[a-z0-9-]{1,32}$/).openapi({ example: 'black' }),
    quantity: z.int().min(1).max(10_000).openapi({ example: 3 }),
    printQuality: PrintQualityEnum.default('STANDARD'),
    infillPercentage: z.int().min(0).max(100).default(20),
    layerHeight: z.number().min(0.04).max(0.6).optional().openapi({ example: 0.16, description: 'mm; defaults to the quality preset' }),
    postProcessing: z
      .array(z.enum(Object.keys(POST_PROCESSING_OPTIONS) as [string, ...string[]]))
      .max(10)
      .default([])
      .refine((a) => new Set(a).size === a.length, 'Duplicate options')
      .openapi({ example: ['support_removal'] }),
  })
  .openapi('OrderItemInput');

export type OrderItemValue = Z.output<typeof OrderItemInput>;

export interface ResolvedItem {
  input: OrderItemValue;
  material: Material;
  layerHeight: number;
}

/** Validates materials, colors and limits of order items against the live catalog and settings. */
export async function resolveItems(items: OrderItemValue[], db: Db = prisma): Promise<ResolvedItem[]> {
  const settings = await getSettings();
  if (items.length > settings.orders.maxItemsPerOrder) {
    throw Errors.unprocessable('TOO_MANY_ITEMS', `At most ${settings.orders.maxItemsPerOrder} items per order`);
  }
  const resolved: ResolvedItem[] = [];
  for (const [index, input] of items.entries()) {
    if (input.quantity > settings.orders.maxQuantityPerItem) {
      throw Errors.unprocessable('QUANTITY_TOO_LARGE', `Maximum quantity per item is ${settings.orders.maxQuantityPerItem}`, { index });
    }
    const material = await findMaterial(input.materialId, db);
    if (!material || material.archivedAt) {
      throw Errors.unprocessable('MATERIAL_NOT_FOUND', `Material "${input.materialId}" does not exist`, { index });
    }
    if (!material.available) {
      throw Errors.unprocessable('MATERIAL_UNAVAILABLE', `Material ${material.name} is currently unavailable`, { index });
    }
    const colors = parseColors(material.colors).filter((c) => c.available);
    if (!colors.some((c) => c.code === input.color)) {
      throw Errors.unprocessable('COLOR_NOT_AVAILABLE', `Color "${input.color}" is not available for ${material.name}`, { index });
    }
    resolved.push({ input, material, layerHeight: input.layerHeight ?? QUALITY_LAYER_HEIGHT[input.printQuality] });
  }
  return resolved;
}
