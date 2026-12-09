import { z } from '../../openapi/zod.js';

const money = z
  .union([z.string(), z.number()])
  .transform((v) => String(v))
  .refine((v) => /^\d{1,8}(\.\d{1,4})?$/.test(v), 'Must be a non-negative decimal');

const quality = z.object({
  /** Default layer height for this quality, mm. */
  layerHeight: z.number().min(0.04).max(0.6),
  /** Price multiplier on material + machine cost. */
  multiplier: z.number().min(0.1).max(10),
  /** Relative print speed (1 = STANDARD). Lower layers print slower. */
  speedFactor: z.number().min(0.05).max(10),
});

/**
 * Pricing configuration stored in PricingRule.configuration (JSON). Validated on write
 * and on read, and snapshotted into every order item when an estimate is made.
 */
export const PricingConfigSchema = z
  .object({
    /** Assumed model weight when the client gives none. Estimates are always preliminary. */
    defaultModelWeightGrams: z.number().positive().max(100_000).default(50),
    qualities: z
      .object({ DRAFT: quality, STANDARD: quality, HIGH: quality, ULTRA: quality })
      .default({
        DRAFT: { layerHeight: 0.28, multiplier: 0.85, speedFactor: 1.4 },
        STANDARD: { layerHeight: 0.2, multiplier: 1, speedFactor: 1 },
        HIGH: { layerHeight: 0.16, multiplier: 1.2, speedFactor: 0.75 },
        ULTRA: { layerHeight: 0.08, multiplier: 1.6, speedFactor: 0.45 },
      }),
    infill: z
      .object({
        /** Infill at which the given weight applies. */
        referencePercent: z.number().min(0).max(100).default(20),
        /** Weight change per infill percent relative to the reference. */
        weightFactorPerPercent: z.number().min(0).max(0.1).default(0.008),
      })
      .prefault({}),
    /** Printing throughput at STANDARD quality, grams per hour. */
    gramsPerHour: z.number().positive().max(1000).default(12),
    machineHourlyRate: money.default('2.50'),
    setupFee: money.default('3.00'),
    minimumOrderPrice: money.default('10.00'),
    quantityDiscounts: z
      .array(z.object({ minQuantity: z.int().min(2), percent: z.number().min(0).max(90) }))
      .max(20)
      .default([
        { minQuantity: 10, percent: 5 },
        { minQuantity: 50, percent: 10 },
      ]),
    postProcessing: z
      .record(
        z.string().regex(/^[a-z0-9_]{1,32}$/),
        z.object({ name: z.string().min(1).max(80), pricePerItem: money }),
      )
      .default({
        support_removal: { name: 'Support removal', pricePerItem: '1.50' },
        sanding: { name: 'Sanding', pricePerItem: '4.00' },
        priming: { name: 'Priming', pricePerItem: '6.00' },
        painting: { name: 'Painting', pricePerItem: '12.00' },
      }),
  })
  .openapi('PricingConfiguration');

export type PricingConfig = z.infer<typeof PricingConfigSchema>;

export const DEFAULT_PRICING_CONFIG: PricingConfig = PricingConfigSchema.parse({});
