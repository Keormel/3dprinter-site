import type { z } from 'zod';
import { prisma, Prisma, type Db } from '../../database/prisma.js';
import { AppError, Errors } from '../../lib/errors.js';
import type { Actor } from '../../common/http/types.js';
import { audit } from '../audit/audit.service.js';
import { findMaterial, parseColors } from '../materials/materials.service.js';
import { getSettings } from '../settings/settings.service.js';
import { DEFAULT_PRICING_CONFIG, PricingConfigSchema, type PricingConfig } from './pricing.config.js';
import { estimateOrder, PricingInputError, type EngineItemInput, type EstimateResult } from './pricing.engine.js';
import type { OrderItemInput, CreatePricingRuleBody, UpdatePricingRuleBody } from './pricing.schemas.js';
import type { Material, PricingRule } from '../../generated/prisma/client.js';

export interface ActivePricing {
  ruleId: string | null;
  config: PricingConfig;
}

export async function getActivePricing(db: Db = prisma): Promise<ActivePricing> {
  const rule = await db.pricingRule.findFirst({ where: { isActive: true } });
  if (!rule) return { ruleId: null, config: DEFAULT_PRICING_CONFIG };
  const parsed = PricingConfigSchema.safeParse(rule.configuration);
  if (!parsed.success) {
    throw new AppError(500, 'PRICING_MISCONFIGURED', 'Active pricing rule has an invalid configuration');
  }
  return { ruleId: rule.id, config: parsed.data };
}

export interface ResolvedItem {
  input: z.output<typeof OrderItemInput>;
  material: Material;
  engineInput: EngineItemInput;
}

/** Validates materials/colors/limits for order or estimate items. */
export async function resolveItems(items: z.output<typeof OrderItemInput>[], db: Db = prisma): Promise<ResolvedItem[]> {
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
    resolved.push({
      input,
      material,
      engineInput: {
        material: {
          id: material.id,
          name: material.name,
          pricePerGram: material.pricePerGram.toString(),
          colors: colors.map((c) => ({ code: c.code, surchargePercent: c.surchargePercent })),
        },
        color: input.color,
        quantity: input.quantity,
        printQuality: input.printQuality,
        infillPercentage: input.infillPercentage,
        layerHeight: input.layerHeight,
        estimatedWeightGrams: input.estimatedWeightGrams,
        postProcessing: input.postProcessing,
      },
    });
  }
  return resolved;
}

export function runEstimate(resolved: ResolvedItem[], config: PricingConfig): EstimateResult {
  try {
    return estimateOrder(resolved.map((r) => r.engineInput), config);
  } catch (err) {
    if (err instanceof PricingInputError) throw Errors.unprocessable(err.code, err.message);
    throw err;
  }
}

export async function estimate(items: z.output<typeof OrderItemInput>[]) {
  const [resolved, pricing, settings] = await Promise.all([resolveItems(items), getActivePricing(), getSettings()]);
  const result = runEstimate(resolved, pricing.config);
  return {
    currency: settings.business.currency,
    ...result,
    postProcessingOptions: Object.entries(pricing.config.postProcessing).map(([code, o]) => ({
      code,
      name: o.name,
      pricePerItem: Number(o.pricePerItem).toFixed(2),
    })),
  };
}

// ───────────── Admin: pricing rules ─────────────

function toRule(r: PricingRule) {
  return { ...r, configuration: PricingConfigSchema.parse(r.configuration) };
}

export async function listRules() {
  const rules = await prisma.pricingRule.findMany({ orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }] });
  return rules.map(toRule);
}

export async function createRule(body: z.output<typeof CreatePricingRuleBody>, actor: Actor) {
  return prisma.$transaction(async (tx) => {
    if (body.activate) await tx.pricingRule.updateMany({ where: { isActive: true }, data: { isActive: false } });
    const rule = await tx.pricingRule.create({
      data: { name: body.name, configuration: body.configuration as Prisma.InputJsonValue, isActive: body.activate },
    });
    await audit(actor, { action: 'pricing_rule.create', entityType: 'pricing_rule', entityId: rule.id, metadata: { activate: body.activate } }, tx);
    return toRule(rule);
  });
}

/**
 * Editing a rule never changes existing orders: each order item stores the
 * configuration snapshot it was priced with, and confirmed prices are stored separately.
 */
export async function updateRule(id: string, body: z.output<typeof UpdatePricingRuleBody>, actor: Actor) {
  return prisma.$transaction(async (tx) => {
    const rule = await tx.pricingRule.update({
      where: { id },
      data: {
        ...(body.name ? { name: body.name } : {}),
        ...(body.configuration ? { configuration: body.configuration as Prisma.InputJsonValue } : {}),
      },
    });
    await audit(actor, { action: 'pricing_rule.update', entityType: 'pricing_rule', entityId: id }, tx);
    return toRule(rule);
  });
}

export async function activateRule(id: string, actor: Actor) {
  return prisma.$transaction(async (tx) => {
    const exists = await tx.pricingRule.findUnique({ where: { id } });
    if (!exists) throw Errors.notFound('PRICING_RULE_NOT_FOUND', 'Pricing rule not found');
    await tx.pricingRule.updateMany({ where: { isActive: true, NOT: { id } }, data: { isActive: false } });
    const rule = await tx.pricingRule.update({ where: { id }, data: { isActive: true } });
    await audit(actor, { action: 'pricing_rule.activate', entityType: 'pricing_rule', entityId: id }, tx);
    return toRule(rule);
  });
}
