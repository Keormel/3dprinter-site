import { D, toMoney, type DecimalValue } from '../../lib/money.js';
import type { PrintQuality } from '../../generated/prisma/enums.js';
import type { PricingConfig } from './pricing.config.js';

/**
 * Pure, deterministic price estimation. No I/O — easy to test and to reason about.
 *
 * IMPORTANT: without a slicer/geometry analysis engine the backend cannot know the
 * real amount of material or print time of a model. Estimates use the weight the
 * client provides (or a configured default) and are always marked preliminary; the
 * final price is confirmed by an administrator.
 */

export interface EngineMaterial {
  id: string;
  name: string;
  pricePerGram: string;
  colors: { code: string; surchargePercent: number }[];
}

export interface EngineItemInput {
  material: EngineMaterial;
  color: string;
  quantity: number;
  printQuality: PrintQuality;
  infillPercentage: number;
  layerHeight?: number;
  estimatedWeightGrams?: number;
  postProcessing: string[];
}

export interface ItemBreakdown {
  materialId: string;
  materialName: string;
  color: string;
  quantity: number;
  printQuality: PrintQuality;
  layerHeight: number;
  infillPercentage: number;
  weightSource: 'client_estimate' | 'default_assumption';
  baseWeightGrams: string;
  effectiveWeightGrams: string;
  estimatedPrintHours: string;
  pricePerGram: string;
  colorSurchargePercent: number;
  unitMaterialCost: string;
  unitMachineCost: string;
  qualityMultiplier: number;
  unitPostProcessing: { code: string; name: string; price: string }[];
  unitPrice: string;
  subtotal: string;
  quantityDiscountPercent: number;
  quantityDiscount: string;
  total: string;
}

export interface EstimateResult {
  items: ItemBreakdown[];
  itemsTotal: string;
  setupFee: string;
  minimumOrderAdjustment: string;
  total: string;
  isPreliminary: true;
  requiresManualReview: boolean;
  notes: string[];
}

export class PricingInputError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function fixed(value: DecimalValue, dp = 2): string {
  return value.toDecimalPlaces(dp).toFixed(dp);
}

export function estimateItem(input: EngineItemInput, config: PricingConfig): ItemBreakdown {
  const quality = config.qualities[input.printQuality];
  if (!quality) throw new PricingInputError('INVALID_PRINT_QUALITY', `Unknown print quality ${input.printQuality}`);

  const color = input.material.colors.find((c) => c.code === input.color);
  if (!color) throw new PricingInputError('COLOR_NOT_AVAILABLE', `Color "${input.color}" is not available for ${input.material.name}`);

  const unknownOption = input.postProcessing.find((code) => !config.postProcessing[code]);
  if (unknownOption) throw new PricingInputError('UNKNOWN_OPTION', `Unknown post-processing option "${unknownOption}"`);

  const weightSource = input.estimatedWeightGrams ? 'client_estimate' : 'default_assumption';
  const baseWeight = new D(input.estimatedWeightGrams ?? config.defaultModelWeightGrams);

  // Infill changes the inner volume only; walls stay constant. Never below 10% of base weight.
  const infillDelta = new D(input.infillPercentage - config.infill.referencePercent);
  const infillFactor = D.max(new D(0.1), new D(1).plus(infillDelta.times(config.infill.weightFactorPerPercent)));
  const effectiveWeight = baseWeight.times(infillFactor);

  const pricePerGram = new D(input.material.pricePerGram);
  const colorFactor = new D(1).plus(new D(color.surchargePercent).dividedBy(100));
  const unitMaterialCost = effectiveWeight.times(pricePerGram).times(colorFactor);

  // Thinner layers than the quality default print slower, proportionally.
  const layerHeight = input.layerHeight ?? quality.layerHeight;
  const layerSpeedFactor = new D(layerHeight).dividedBy(quality.layerHeight);
  const gramsPerHour = new D(config.gramsPerHour).times(quality.speedFactor).times(layerSpeedFactor);
  const printHours = effectiveWeight.dividedBy(gramsPerHour);
  const unitMachineCost = printHours.times(config.machineHourlyRate);

  const unitPrintCost = unitMaterialCost.plus(unitMachineCost).times(quality.multiplier);

  const postProcessing = input.postProcessing.map((code) => {
    const option = config.postProcessing[code]!;
    return { code, name: option.name, price: toMoney(option.pricePerItem).toFixed(2) };
  });
  const unitPost = postProcessing.reduce((sum, p) => sum.plus(p.price), new D(0));

  const unitPrice = toMoney(unitPrintCost.plus(unitPost));
  const subtotal = unitPrice.times(input.quantity);

  const discountPercent = config.quantityDiscounts
    .filter((d) => input.quantity >= d.minQuantity)
    .reduce((max, d) => Math.max(max, d.percent), 0);
  const discount = toMoney(subtotal.times(discountPercent).dividedBy(100));
  const total = toMoney(subtotal.minus(discount));

  return {
    materialId: input.material.id,
    materialName: input.material.name,
    color: input.color,
    quantity: input.quantity,
    printQuality: input.printQuality,
    layerHeight,
    infillPercentage: input.infillPercentage,
    weightSource,
    baseWeightGrams: fixed(baseWeight),
    effectiveWeightGrams: fixed(effectiveWeight),
    estimatedPrintHours: fixed(printHours),
    pricePerGram: pricePerGram.toFixed(4),
    colorSurchargePercent: color.surchargePercent,
    unitMaterialCost: fixed(unitMaterialCost),
    unitMachineCost: fixed(unitMachineCost),
    qualityMultiplier: quality.multiplier,
    unitPostProcessing: postProcessing,
    unitPrice: unitPrice.toFixed(2),
    subtotal: toMoney(subtotal).toFixed(2),
    quantityDiscountPercent: discountPercent,
    quantityDiscount: discount.toFixed(2),
    total: total.toFixed(2),
  };
}

export function estimateOrder(items: EngineItemInput[], config: PricingConfig): EstimateResult {
  if (items.length === 0) throw new PricingInputError('NO_ITEMS', 'At least one item is required');
  const breakdowns = items.map((item) => estimateItem(item, config));

  const itemsTotal = breakdowns.reduce((sum, b) => sum.plus(b.total), new D(0));
  const setupFee = toMoney(config.setupFee);
  const beforeMinimum = itemsTotal.plus(setupFee);
  const minimum = toMoney(config.minimumOrderPrice);
  const adjustment = beforeMinimum.lessThan(minimum) ? minimum.minus(beforeMinimum) : new D(0);
  const total = toMoney(beforeMinimum.plus(adjustment));

  const usedDefaultWeight = breakdowns.some((b) => b.weightSource === 'default_assumption');
  const notes = [
    'This is a preliminary estimate. The final price is confirmed by our team after reviewing the model.',
  ];
  if (usedDefaultWeight) {
    notes.push(`Model weight was not provided; an assumed weight of ${config.defaultModelWeightGrams} g per part was used.`);
  }
  if (adjustment.greaterThan(0)) notes.push(`Minimum order price of ${minimum.toFixed(2)} applies.`);

  return {
    items: breakdowns,
    itemsTotal: toMoney(itemsTotal).toFixed(2),
    setupFee: setupFee.toFixed(2),
    minimumOrderAdjustment: toMoney(adjustment).toFixed(2),
    total: total.toFixed(2),
    isPreliminary: true,
    requiresManualReview: true,
    notes,
  };
}
