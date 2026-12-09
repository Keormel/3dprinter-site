import { z } from '../../openapi/zod.js';
import { PricingConfigSchema } from './pricing.config.js';

export const PrintQualityEnum = z.enum(['DRAFT', 'STANDARD', 'HIGH', 'ULTRA']).openapi('PrintQuality');

export const OrderItemInput = z
  .strictObject({
    materialId: z.string().min(1).max(64).openapi({ description: 'Material UUID or slug', example: 'pla' }),
    color: z.string().regex(/^[a-z0-9-]{1,32}$/).openapi({ example: 'black' }),
    quantity: z.int().min(1).max(10_000).openapi({ example: 3 }),
    printQuality: PrintQualityEnum.default('STANDARD'),
    infillPercentage: z.int().min(0).max(100).default(20),
    layerHeight: z.number().min(0.04).max(0.6).optional().openapi({ example: 0.16, description: 'mm; defaults to the quality preset' }),
    estimatedWeightGrams: z.number().positive().max(100_000).optional()
      .openapi({ description: 'Optional weight per part (e.g. from the client\'s slicer). Improves the estimate.' }),
    postProcessing: z.array(z.string().regex(/^[a-z0-9_]{1,32}$/)).max(10).default([])
      .refine((a) => new Set(a).size === a.length, 'Duplicate options').openapi({ example: ['support_removal'] }),
  })
  .openapi('OrderItemInput');

export const EstimateBody = z
  .strictObject({ items: z.array(OrderItemInput).min(1).max(50) })
  .openapi('EstimateRequest');

export const ItemBreakdownSchema = z
  .object({
    materialId: z.string(), materialName: z.string(), color: z.string(), quantity: z.number().int(),
    printQuality: PrintQualityEnum, layerHeight: z.number(), infillPercentage: z.number(),
    weightSource: z.enum(['client_estimate', 'default_assumption']),
    baseWeightGrams: z.string(), effectiveWeightGrams: z.string(), estimatedPrintHours: z.string(),
    pricePerGram: z.string(), colorSurchargePercent: z.number(), unitMaterialCost: z.string(), unitMachineCost: z.string(),
    qualityMultiplier: z.number(),
    unitPostProcessing: z.array(z.object({ code: z.string(), name: z.string(), price: z.string() })),
    unitPrice: z.string(), subtotal: z.string(), quantityDiscountPercent: z.number(), quantityDiscount: z.string(), total: z.string(),
  })
  .openapi('ItemPriceBreakdown');

export const EstimateResponse = z
  .object({
    currency: z.string().openapi({ example: 'EUR' }),
    items: z.array(ItemBreakdownSchema),
    itemsTotal: z.string(), setupFee: z.string(), minimumOrderAdjustment: z.string(),
    total: z.string().openapi({ example: '45.00' }),
    isPreliminary: z.literal(true),
    requiresManualReview: z.boolean(),
    notes: z.array(z.string()),
    postProcessingOptions: z.array(z.object({ code: z.string(), name: z.string(), pricePerItem: z.string() })),
  })
  .openapi('EstimateResponse');

export const PricingRuleSchema = z
  .object({
    id: z.uuid(), name: z.string(), isActive: z.boolean(), configuration: PricingConfigSchema,
    createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(),
  })
  .openapi('PricingRule');

export const CreatePricingRuleBody = z
  .strictObject({ name: z.string().min(1).max(120), configuration: PricingConfigSchema, activate: z.boolean().default(false) })
  .openapi('CreatePricingRuleRequest');

export const UpdatePricingRuleBody = z
  .strictObject({ name: z.string().min(1).max(120).optional(), configuration: PricingConfigSchema.optional() })
  .refine((b) => Object.keys(b).length > 0, 'At least one field is required')
  .openapi('UpdatePricingRuleRequest');
