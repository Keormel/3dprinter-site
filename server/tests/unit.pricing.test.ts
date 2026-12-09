import { describe, expect, it } from 'vitest';
import { estimateItem, estimateOrder, PricingInputError, type EngineItemInput } from '../src/modules/pricing/pricing.engine.js';
import { DEFAULT_PRICING_CONFIG, PricingConfigSchema } from '../src/modules/pricing/pricing.config.js';

const material = {
  id: 'm1', name: 'PLA', pricePerGram: '0.05',
  colors: [{ code: 'black', surchargePercent: 0 }, { code: 'gold', surchargePercent: 20 }],
};
const base: EngineItemInput = {
  material, color: 'black', quantity: 1, printQuality: 'STANDARD', infillPercentage: 20, estimatedWeightGrams: 100, postProcessing: [],
};
const cfg = DEFAULT_PRICING_CONFIG;

describe('pricing engine', () => {
  it('calculates material + machine cost deterministically', () => {
    const r = estimateItem(base, cfg);
    // 100 g × 0.05 = 5.00 material; 100 g / 12 g/h = 8.333 h × 2.50 = 20.83 machine
    expect(r.unitMaterialCost).toBe('5.00');
    expect(r.unitMachineCost).toBe('20.83');
    expect(r.unitPrice).toBe('25.83');
    expect(r.total).toBe('25.83');
    expect(r.weightSource).toBe('client_estimate');
  });

  it('applies quality multiplier, color surcharge, infill and post-processing', () => {
    const std = estimateItem(base, cfg);
    const high = estimateItem({ ...base, printQuality: 'HIGH' }, cfg);
    expect(Number(high.unitPrice)).toBeGreaterThan(Number(std.unitPrice));

    const gold = estimateItem({ ...base, color: 'gold' }, cfg);
    expect(gold.unitMaterialCost).toBe('6.00'); // +20 %

    const dense = estimateItem({ ...base, infillPercentage: 100 }, cfg);
    expect(dense.effectiveWeightGrams).toBe('164.00'); // 1 + 80 × 0.008

    const sanded = estimateItem({ ...base, postProcessing: ['sanding'] }, cfg);
    expect(Number(sanded.unitPrice) - Number(std.unitPrice)).toBeCloseTo(4, 2);
  });

  it('applies the best matching quantity discount', () => {
    const r = estimateItem({ ...base, quantity: 50 }, cfg);
    expect(r.quantityDiscountPercent).toBe(10);
    expect(r.subtotal).toBe('1291.50');
    expect(r.quantityDiscount).toBe('129.15');
    expect(r.total).toBe('1162.35');
  });

  it('uses default weight when none is given and says so', () => {
    const r = estimateOrder([{ ...base, estimatedWeightGrams: undefined }], cfg);
    expect(r.items[0]!.weightSource).toBe('default_assumption');
    expect(r.items[0]!.baseWeightGrams).toBe('50.00');
    expect(r.isPreliminary).toBe(true);
    expect(r.notes.join(' ')).toMatch(/assumed weight/);
  });

  it('adds setup fee and enforces the minimum order price', () => {
    const tiny = estimateOrder([{ ...base, estimatedWeightGrams: 1 }], cfg);
    expect(tiny.setupFee).toBe('3.00');
    expect(tiny.total).toBe('10.00');
    expect(Number(tiny.minimumOrderAdjustment)).toBeGreaterThan(0);
  });

  it('never uses floating point for money (sums exactly)', () => {
    const r = estimateOrder([{ ...base, estimatedWeightGrams: 33.3, quantity: 3 }, { ...base, estimatedWeightGrams: 0.1 }], cfg);
    const sum = r.items.reduce((s, i) => s + Math.round(Number(i.total) * 100), 0) + 300 + Math.round(Number(r.minimumOrderAdjustment) * 100);
    expect(Math.round(Number(r.total) * 100)).toBe(sum);
    expect(r.total).toMatch(/^\d+\.\d{2}$/);
  });

  it('rejects unavailable colors and unknown options', () => {
    expect(() => estimateItem({ ...base, color: 'pink' }, cfg)).toThrow(PricingInputError);
    expect(() => estimateItem({ ...base, postProcessing: ['gold_plating'] }, cfg)).toThrow(/Unknown post-processing/);
  });

  it('validates stored configuration', () => {
    expect(PricingConfigSchema.safeParse({ machineHourlyRate: '-1' }).success).toBe(false);
    expect(PricingConfigSchema.safeParse({ gramsPerHour: 0 }).success).toBe(false);
    expect(PricingConfigSchema.parse({}).setupFee).toBe('3.00');
  });
});
