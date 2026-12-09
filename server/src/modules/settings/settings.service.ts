import { prisma, Prisma } from '../../database/prisma.js';
import { z } from '../../openapi/zod.js';
import type { Actor } from '../../common/http/types.js';
import { audit } from '../audit/audit.service.js';

/**
 * Typed application settings stored as JSON rows (one row per section).
 * Defaults apply for anything not yet stored, so a fresh database works out of the box.
 */
export const SUPPORTED_EXTENSIONS = ['stl', '3mf', 'obj', 'step', 'stp'] as const;

export const BusinessSettings = z
  .object({
    companyName: z.string().min(1).max(120).default('3D Print Studio'),
    contactEmail: z.email().nullable().default(null),
    contactPhone: z.string().max(40).nullable().default(null),
    /** Telegram username clients can write to for support (without @). */
    supportTelegram: z.string().regex(/^[A-Za-z0-9_]{5,32}$/).nullable().default(null),
    /** Short text for the bot's "About" section. */
    about: z.string().max(1000).nullable().default(null),
    timezone: z.string().max(64).default('Europe/Chisinau'),
  })
  .openapi('BusinessSettings');

export const OrderSettings = z
  .object({
    acceptingOrders: z.boolean().default(true),
    maxFilesPerOrder: z.int().min(1).max(50).default(10),
    maxFileSizeMb: z.int().min(1).max(1024).default(150),
    allowedExtensions: z.array(z.enum(SUPPORTED_EXTENSIONS)).min(1).default([...SUPPORTED_EXTENSIONS]),
    maxItemsPerOrder: z.int().min(1).max(50).default(10),
    maxQuantityPerItem: z.int().min(1).max(10_000).default(100),
    pendingUploadRetentionHours: z.int().min(1).max(720).default(24),
  })
  .openapi('OrderSettings');

export const NotificationSettings = z
  .object({
    telegramEnabled: z.boolean().default(true),
    notifyOnStatusChange: z.boolean().default(false),
    /** Send Telegram clients an update when their order status changes. */
    notifyClientsOnStatusChange: z.boolean().default(true),
  })
  .openapi('NotificationSettings');

export const SettingsSchema = z
  .object({
    business: BusinessSettings.prefault({}),
    orders: OrderSettings.prefault({}),
    notifications: NotificationSettings.prefault({}),
  })
  .openapi('Settings');

export type Settings = z.infer<typeof SettingsSchema>;
type Section = keyof Settings;

export const SettingsPatch = z
  .strictObject({
    business: BusinessSettings.partial().strict().optional(),
    orders: OrderSettings.partial().strict().optional(),
    notifications: NotificationSettings.partial().strict().optional(),
  })
  .openapi('SettingsPatch');

const CACHE_TTL_MS = 15_000;
let cache: { value: Settings; at: number } | undefined;

export function invalidateSettingsCache(): void {
  cache = undefined;
}

export async function getSettings(): Promise<Settings> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value;
  const rows = await prisma.setting.findMany({ where: { key: { in: ['business', 'orders', 'notifications'] } } });
  const raw: Record<string, unknown> = {};
  for (const row of rows) raw[row.key] = row.value;
  // Stored values that became invalid (e.g. after a schema change) fall back to defaults per section.
  const parsed = SettingsSchema.safeParse(raw);
  const value = parsed.success
    ? parsed.data
    : SettingsSchema.parse(
        Object.fromEntries(
          (['business', 'orders', 'notifications'] as const).map((k) => [
            k,
            SettingsSchema.shape[k].safeParse(raw[k]).success ? raw[k] : {},
          ]),
        ),
      );
  cache = { value, at: Date.now() };
  return value;
}

export async function updateSettings(patch: z.infer<typeof SettingsPatch>, actor: Actor): Promise<Settings> {
  const current = await getSettings();
  const next = SettingsSchema.parse({
    business: { ...current.business, ...patch.business },
    orders: { ...current.orders, ...patch.orders },
    notifications: { ...current.notifications, ...patch.notifications },
  });

  await prisma.$transaction(async (tx) => {
    for (const key of Object.keys(patch) as Section[]) {
      if (!patch[key]) continue;
      await tx.setting.upsert({
        where: { key },
        create: { key, value: next[key] as Prisma.InputJsonValue, updatedById: actor.adminId ?? null },
        update: { value: next[key] as Prisma.InputJsonValue, updatedById: actor.adminId ?? null },
      });
    }
    await audit(actor, { action: 'settings.update', entityType: 'settings', metadata: { changed: patch } }, tx);
  });

  invalidateSettingsCache();
  return getSettings();
}
