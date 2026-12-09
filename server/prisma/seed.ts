/**
 * Idempotent seed: initial SUPER_ADMIN, the materials/colors used by the frontend,
 * the default pricing rule and default settings. Safe to run repeatedly —
 * existing records are never overwritten.
 *
 *   SEED_SUPER_ADMIN_EMAIL=owner@example.com SEED_SUPER_ADMIN_PASSWORD=... npm run db:seed
 */
import { prisma } from '../src/database/prisma.js';
import { hashPassword, PASSWORD_POLICY } from '../src/modules/auth/password.js';
import { DEFAULT_PRICING_CONFIG } from '../src/modules/pricing/pricing.config.js';

const COLORS = [
  { code: 'white', name: 'Белый', hex: '#f0f0f2', surchargePercent: 0, available: true },
  { code: 'black', name: 'Чёрный', hex: '#1a1a1e', surchargePercent: 0, available: true },
  { code: 'gray', name: 'Серый', hex: '#6b6b78', surchargePercent: 0, available: true },
  { code: 'red', name: 'Красный', hex: '#c95d3a', surchargePercent: 0, available: true },
  { code: 'orange', name: 'Оранжевый', hex: '#e8a634', surchargePercent: 0, available: true },
  { code: 'blue', name: 'Синий', hex: '#3b82f6', surchargePercent: 0, available: true },
  { code: 'green', name: 'Зелёный', hex: '#2dd4a8', surchargePercent: 0, available: true },
  { code: 'natural', name: 'Натуральный', hex: '#d4c5a9', surchargePercent: 0, available: true },
];

const MATERIALS = [
  {
    slug: 'pla', name: 'PLA', pricePerGram: '0.0500', sortOrder: 1,
    description: 'Полилактид. Самый популярный материал: легко печатается, отличное качество поверхности. Прототипы, декор, образование.',
  },
  {
    slug: 'petg', name: 'PETG', pricePerGram: '0.0600', sortOrder: 2,
    description: 'Полиэтилентерефталатгликоль. Химическая стойкость и долговечность. Функциональные детали, улица.',
  },
  {
    slug: 'abs', name: 'ABS', pricePerGram: '0.0650', sortOrder: 3,
    description: 'Акрилонитрилбутадиенстирол. Ударопрочность и термостойкость. Инженерия, автомобили, электроника.',
  },
];

async function main() {
  const email = process.env.SEED_SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_SUPER_ADMIN_PASSWORD;
  if (email && password) {
    if (password.length < PASSWORD_POLICY.minLength) {
      throw new Error(`SEED_SUPER_ADMIN_PASSWORD must be at least ${PASSWORD_POLICY.minLength} characters`);
    }
    const existing = await prisma.admin.findUnique({ where: { email } });
    if (!existing) {
      await prisma.admin.create({ data: { email, name: 'Owner', role: 'SUPER_ADMIN', passwordHash: await hashPassword(password) } });
      console.log(`Created SUPER_ADMIN ${email}`);
    } else {
      console.log(`Admin ${email} already exists — unchanged`);
    }
  } else {
    console.log('SEED_SUPER_ADMIN_EMAIL / SEED_SUPER_ADMIN_PASSWORD not set — skipping admin creation');
  }

  for (const m of MATERIALS) {
    const exists = await prisma.material.findUnique({ where: { slug: m.slug } });
    if (!exists) {
      await prisma.material.create({ data: { ...m, colors: COLORS } });
      console.log(`Created material ${m.name}`);
    }
  }

  if ((await prisma.pricingRule.count()) === 0) {
    await prisma.pricingRule.create({ data: { name: 'Default pricing', configuration: DEFAULT_PRICING_CONFIG, isActive: true } });
    console.log('Created default pricing rule');
  }
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (err) => {
    console.error(err);
    await prisma.$disconnect();
    process.exit(1);
  });
